#![cfg(test)]

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{storage::Instance as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

/// The owner's own spending key (`Config.agent`): who pays in a test that names no agent.
/// These are v4's tests, kept to show that every rule v4 enforced still holds; in v4 the
/// spender was implied, in v5 `pay` names it.
fn root(client: &TreasuryClient) -> Address {
    client.get_config().agent
}

/// Deploy a fresh treasury + test token (funded with 500 units) and return the
/// handles the tests need. `daily_limit` / `per_task_limit` go to the constructor.
fn setup<'a>(
    env: &'a Env,
    daily_limit: i128,
    per_task_limit: i128,
) -> (Address, TreasuryClient<'a>, TokenClient<'a>) {
    let admin = Address::generate(env);
    let payee = Address::generate(env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(env, &token_addr);
    let token = TokenClient::new(env, &token_addr);

    let id = env.register(
        Treasury,
        (admin, token_addr, daily_limit, per_task_limit, 0_i128),
    );
    let client = TreasuryClient::new(env, &id);
    token_admin.mint(&id, &500_i128);

    (payee, client, token)
}

/// A day the agent is allowed to fill cannot be one the compliance circuit is unable to
/// prove. The circuit takes a fixed batch of MAX_BATCH payments, each capped at
/// `per_task_limit`, and forces their sum to equal the period's on-chain total — so a
/// daily limit above `MAX_BATCH * per_task_limit` buys the agent spending capacity that
/// no attestation can ever cover. That day would simply go unproved, and because the
/// verifier only requires periods to move forward, it would vanish from the record
/// without a trace. Refuse the policy instead.
#[test]
#[should_panic]
fn constructor_rejects_a_daily_limit_the_circuit_could_never_prove() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    // One unit past what MAX_BATCH payments of per_task_limit can add up to.
    env.register(
        Treasury,
        (admin, sac.address(), MAX_BATCH * 100 + 1, 100_i128, 0_i128),
    );
}

/// …while a policy that exactly fills the batch is legitimate and must still deploy.
#[test]
fn constructor_accepts_a_daily_limit_the_batch_exactly_covers() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, MAX_BATCH * 100, 100_i128);
    assert_eq!(client.get_config().daily_limit, MAX_BATCH * 100);
}

/// The same ceiling has to hold when the policy is changed later, or the treasury would
/// simply be walked past it after deployment.
#[test]
fn set_limits_holds_the_provable_ceiling_too() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    assert_eq!(
        client.try_set_limits(&(MAX_BATCH * 10 + 1), &10_i128),
        Err(Ok(Error::InvalidLimits))
    );
    client.set_limits(&(MAX_BATCH * 10), &10_i128); // at the ceiling: allowed
    assert_eq!(client.get_config().daily_limit, MAX_BATCH * 10);
}

#[test]
fn pay_accounting_and_rejections() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let payee = Address::generate(&env);
    let attacker = Address::generate(&env);

    // Deploy a test token (Stellar Asset Contract) with `admin` as issuer.
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);
    let token = TokenClient::new(&env, &token_addr);

    // Deploy the treasury: daily_limit = 1000, per_task_limit = 100.
    let id = env.register(
        Treasury,
        (
            admin.clone(),
            token_addr.clone(),
            1000_i128,
            100_i128,
            0_i128,
        ),
    );
    let client = TreasuryClient::new(&env, &id);

    // Fund the treasury with 500 units.
    token_admin.mint(&id, &500_i128);
    assert_eq!(client.balance(), 500);

    // Whitelist the payee.
    client.add_payee(&payee);
    assert!(client.is_payee(&payee));

    // Legit payment within limits.
    client.pay(&root(&client), &1_u64, &payee, &50_i128);
    assert_eq!(token.balance(&payee), 50);
    assert_eq!(client.task_spent(&1), 50);
    assert_eq!(client.day_spent(), 50);

    // Reject: recipient not whitelisted (the "rogue / prompt-injected" case).
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &attacker, &10_i128),
        Err(Ok(Error::PayeeNotWhitelisted))
    );
    assert_eq!(token.balance(&attacker), 0);

    // Reject: exceeds per-task limit.
    assert_eq!(
        client.try_pay(&root(&client), &3_u64, &payee, &200_i128),
        Err(Ok(Error::ExceedsTaskLimit))
    );

    // Second valid payment accumulates daily + task spend.
    client.pay(&root(&client), &1_u64, &payee, &30_i128);
    assert_eq!(client.task_spent(&1), 80);
    assert_eq!(client.day_spent(), 80);
}

/// The daily limit is enforced even when each individual payment is within the
/// per-task limit. (This path — Error #4 — was previously untested.)
#[test]
fn exceeds_daily_limit_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 60_i128);

    client.add_payee(&payee);
    client.pay(&root(&client), &1_u64, &payee, &60_i128);
    assert_eq!(client.day_spent(), 60);

    // 50 is within per-task (60) but would push the day to 110 > 100 → rejected.
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &50_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );

    // Hitting the daily limit exactly (60 + 40 = 100) is still allowed.
    client.pay(&root(&client), &3_u64, &payee, &40_i128);
    assert_eq!(client.day_spent(), 100);
    assert_eq!(token.balance(&payee), 100);
}

/// The rolling 24h window frees capacity as buckets age out: a full 24 hours
/// after a max-limit spend, the whole allowance is available again.
#[test]
fn daily_window_frees_after_24h() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 100_i128);

    client.add_payee(&payee);
    client.pay(&root(&client), &1_u64, &payee, &100_i128); // lands in the hour-0 bucket
    assert_eq!(client.day_spent(), 100);
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );

    // The hour-0 bucket falls out once hour 25 starts — a spend is held for a full
    // 24h from when it landed, not from the top of its hour (see
    // `window_never_frees_before_a_full_24h`).
    env.ledger()
        .with_mut(|li| li.timestamp = SECONDS_PER_DAY + 3_600);
    assert_eq!(client.day_spent(), 0);
    client.pay(&root(&client), &3_u64, &payee, &100_i128);
    assert_eq!(client.day_spent(), 100);
    assert_eq!(token.balance(&payee), 200);
}

/// Once a payee is removed from the whitelist, payments to it are rejected.
#[test]
fn rejects_payment_after_payee_removed() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    client.add_payee(&payee);
    client.pay(&root(&client), &1_u64, &payee, &10_i128);

    client.remove_payee(&payee);
    assert!(!client.is_payee(&payee));
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &10_i128),
        Err(Ok(Error::PayeeNotWhitelisted))
    );
}

/// Zero and negative amounts are rejected before any transfer is attempted.
#[test]
fn rejects_zero_and_negative_amount() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    client.add_payee(&payee);
    assert_eq!(
        client.try_pay(&root(&client), &1_u64, &payee, &0_i128),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &-5_i128),
        Err(Ok(Error::InvalidAmount))
    );
}

/// A payment exactly at the per-task limit is allowed; one unit over is rejected.
#[test]
fn per_task_limit_boundary() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);

    client.add_payee(&payee);
    client.pay(&root(&client), &1_u64, &payee, &100_i128);
    assert_eq!(token.balance(&payee), 100);
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &101_i128),
        Err(Ok(Error::ExceedsTaskLimit))
    );
}

// --- reputation gate (ERC-8004-style) ------------------------------------------

/// A minimal mock of an ERC-8004 reputation registry: stores a score per agent.
#[contract]
pub struct MockReputation;

#[contractimpl]
impl MockReputation {
    pub fn set_score(env: Env, agent: Address, score: i128) {
        env.storage().persistent().set(&agent, &score);
    }
    pub fn reputation_of(env: Env, agent: Address) -> i128 {
        env.storage().persistent().get(&agent).unwrap_or(0)
    }
}

/// A non-whitelisted payee can be paid once it clears the reputation threshold.
#[test]
fn reputation_gated_payee_allowed() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, token) = setup(&env, 1000_i128, 100_i128);

    let rep_id = env.register(MockReputation, ());
    let rep = MockReputationClient::new(&env, &rep_id);

    // a brand-new agent, NOT on the whitelist, but reputable
    let reputable = Address::generate(&env);
    rep.set_score(&reputable, &80_i128);

    // turn on the gate: min reputation = 50
    client.set_reputation_policy(&rep_id, &50_i128);
    assert_eq!(client.get_reputation_policy(), Some((rep_id.clone(), 50_i128)));

    // pays even though `reputable` was never whitelisted
    client.pay(&root(&client), &1_u64, &reputable, &40_i128);
    assert_eq!(token.balance(&reputable), 40);
}

/// Below the reputation threshold (and not whitelisted) → rejected.
#[test]
fn below_reputation_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    let rep_id = env.register(MockReputation, ());
    let rep = MockReputationClient::new(&env, &rep_id);

    let shady = Address::generate(&env);
    rep.set_score(&shady, &10_i128);

    client.set_reputation_policy(&rep_id, &50_i128);

    assert_eq!(
        client.try_pay(&root(&client), &1_u64, &shady, &10_i128),
        Err(Ok(Error::BelowReputationThreshold))
    );
}

/// A whitelisted payee is always allowed — whitelist OR reputation, either suffices.
#[test]
fn whitelisted_payee_bypasses_reputation() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);

    // gate on, but `payee` has score 0 in the mock — the whitelist still lets it through
    let rep_id = env.register(MockReputation, ());
    client.set_reputation_policy(&rep_id, &50_i128);

    client.add_payee(&payee);
    client.pay(&root(&client), &1_u64, &payee, &25_i128);
    assert_eq!(token.balance(&payee), 25);
}

// --- escrow: outcome-bound payments --------------------------------------------

/// Lock funds for a payee, then release on approval: payee paid, spend accounted,
/// lock cleared, funds only move at release.
#[test]
fn escrow_lock_and_release() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &7_u64, &payee, &60_i128, &SECONDS_PER_DAY);
    assert_eq!(client.locked(), 60);
    assert_eq!(client.balance(), 500); // reserved, not yet moved
    assert_eq!(token.balance(&payee), 0);

    client.release_escrow(&id);
    assert_eq!(token.balance(&payee), 60);
    assert_eq!(client.day_spent(), 60);
    assert_eq!(client.task_spent(&7), 60);
    assert_eq!(client.locked(), 0);
    assert!(client.get_escrow(&id).is_none());
}

/// After the deadline, the agent reclaims an undelivered escrow — funds unlock,
/// nothing is paid out.
#[test]
fn escrow_refund_after_deadline() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &80_i128, &SECONDS_PER_DAY);
    assert_eq!(client.locked(), 80);

    env.ledger().with_mut(|li| li.timestamp = SECONDS_PER_DAY); // reach the deadline
    client.refund_escrow(&id);

    assert_eq!(client.locked(), 0);
    assert_eq!(token.balance(&payee), 0);
    assert_eq!(client.balance(), 500); // funds stayed in the treasury
    assert!(client.get_escrow(&id).is_none());
}

/// Refunding before the deadline is rejected.
#[test]
fn escrow_refund_before_deadline_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &80_i128, &SECONDS_PER_DAY);
    assert_eq!(
        client.try_refund_escrow(&id),
        Err(Ok(Error::DeadlineNotReached))
    );
}

/// Escrow creation honors the same payee gate + per-task limit as a direct payment.
#[test]
fn escrow_create_enforces_per_task_and_payee() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    // not whitelisted (no reputation policy) → rejected
    assert_eq!(
        client.try_create_escrow(&root(&client), &1_u64, &payee, &50_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::PayeeNotWhitelisted))
    );

    client.add_payee(&payee);
    // over the per-task limit (100) → rejected
    assert_eq!(
        client.try_create_escrow(&root(&client), &2_u64, &payee, &101_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::ExceedsTaskLimit))
    );
}

/// Cannot lock more than the free balance (treasury balance minus already-locked).
#[test]
fn escrow_insufficient_free_balance() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 500_i128);
    client.add_payee(&payee);

    client.create_escrow(&root(&client), &1_u64, &payee, &400_i128, &SECONDS_PER_DAY); // locks 400 → free 100
    assert_eq!(
        client.try_create_escrow(&root(&client), &2_u64, &payee, &200_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::InsufficientFreeBalance))
    );
}

/// pay() must not spend funds reserved by open escrows — the free-balance
/// invariant (balance >= locked) holds on the direct-pay path too, so an
/// accepted escrow can always be honored at release.
#[test]
fn pay_cannot_spend_escrow_locked_funds() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 500_i128);
    client.add_payee(&payee);

    // Reserve 400 of the 500 balance → free = 100.
    let id = client.create_escrow(&root(&client), &1_u64, &payee, &400_i128, &SECONDS_PER_DAY);

    // A direct pay beyond the free balance is rejected (this was the bug).
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &150_i128),
        Err(Ok(Error::InsufficientFreeBalance))
    );

    // Exactly the free balance still clears…
    client.pay(&root(&client), &2_u64, &payee, &100_i128);
    assert_eq!(token.balance(&payee), 100);

    // …and the escrow can still be honored afterwards.
    client.release_escrow(&id);
    assert_eq!(token.balance(&payee), 500);
    assert_eq!(client.locked(), 0);
    assert_eq!(client.balance(), 0);
}

// --- auth: the wrong signer can never move funds or mutate policy ---------------

/// Only the agent `pay` names can trigger it — a call signed by anyone else (here: the
/// owner, for an agent's payment) is rejected by `require_auth` before any effect.
#[test]
fn pay_requires_agent_auth() {
    let env = Env::default();

    let admin = Address::generate(&env);
    let agent = Address::generate(&env);
    let payee = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);
    let token = TokenClient::new(&env, &token_addr);

    let id = env.register(
        Treasury,
        (admin.clone(), token_addr, 1000_i128, 100_i128, 0_i128),
    );
    let client = TreasuryClient::new(&env, &id);

    env.mock_all_auths();
    token_admin.mint(&id, &500_i128);
    client.add_payee(&payee);
    client.set_budget(&agent, &3_600_u64, &100_i128, &soroban_sdk::Vec::new(&env));

    // Sign as the ADMIN — `pay` requires the auth of the agent it names, so the host
    // rejects it: not even the owner spends an agent's budget in its name.
    env.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "pay",
            args: (agent.clone(), 1_u64, payee.clone(), 10_i128).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_pay(&agent, &1_u64, &payee, &10_i128).is_err());
    assert_eq!(token.balance(&payee), 0);
    assert_eq!(client.day_spent(), 0);
}

/// Admin-gated mutations reject unauthenticated calls.
#[test]
fn add_payee_requires_admin_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    // Leave mock mode: with no auths provided, `require_auth` must trap.
    env.set_auths(&[]);
    assert!(client.try_add_payee(&payee).is_err());
    assert!(!client.is_payee(&payee));
}

/// Releasing an escrow is the admin's call — nobody else can trigger the payout.
#[test]
fn release_escrow_requires_admin_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);
    let id = client.create_escrow(&root(&client), &1_u64, &payee, &60_i128, &SECONDS_PER_DAY);

    env.set_auths(&[]);
    assert!(client.try_release_escrow(&id).is_err());
    assert_eq!(client.locked(), 60);
    assert_eq!(token.balance(&payee), 0);
    assert!(client.get_escrow(&id).is_some());
}

// --- escrow lifecycle edges ------------------------------------------------------

/// Unknown escrow ids surface `EscrowNotFound` from both entry points.
#[test]
fn escrow_unknown_id_not_found() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    assert_eq!(
        client.try_release_escrow(&999_u64),
        Err(Ok(Error::EscrowNotFound))
    );
    assert_eq!(
        client.try_refund_escrow(&999_u64),
        Err(Ok(Error::EscrowNotFound))
    );
}

/// The daily limit is charged when an escrow is committed, not when it is released: a
/// commitment the day cannot hold is refused at `create_escrow`, and release charges nothing.
#[test]
fn escrow_commitment_respects_the_daily_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    // 60 paid leaves 40 of the 100/day allowance. A 50 commitment no longer gets
    // accepted-then-blocked-at-release; it is refused at the moment it is made.
    client.pay(&root(&client), &1_u64, &payee, &60_i128);
    assert_eq!(
        client.try_create_escrow(&root(&client), &2_u64, &payee, &50_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::ExceedsDailyLimit))
    );

    // What fits, fits — and settles without touching the allowance a second time.
    let id = client.create_escrow(&root(&client), &3_u64, &payee, &40_i128, &SECONDS_PER_DAY);
    assert_eq!(client.day_spent(), 100);
    client.release_escrow(&id);
    assert_eq!(client.day_spent(), 100);
    assert_eq!(token.balance(&payee), 100);
}

/// A released escrow is gone — a second release cannot double-pay.
#[test]
fn escrow_double_release_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &60_i128, &SECONDS_PER_DAY);
    client.release_escrow(&id);
    assert_eq!(
        client.try_release_escrow(&id),
        Err(Ok(Error::EscrowNotFound))
    );
    assert_eq!(token.balance(&payee), 60);
    assert_eq!(client.locked(), 0);
}

/// A refunded escrow cannot be released afterwards.
#[test]
fn escrow_release_after_refund_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &80_i128, &SECONDS_PER_DAY);
    env.ledger().with_mut(|li| li.timestamp = SECONDS_PER_DAY);
    client.refund_escrow(&id);

    assert_eq!(
        client.try_release_escrow(&id),
        Err(Ok(Error::EscrowNotFound))
    );
    assert_eq!(client.balance(), 500);
    assert_eq!(token.balance(&payee), 0);
}

/// The reputation gate is inclusive: a score exactly at the threshold clears,
/// one point below is rejected (`score >= min`).
#[test]
fn reputation_exact_threshold_allowed() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, token) = setup(&env, 1000_i128, 100_i128);

    let rep_id = env.register(MockReputation, ());
    let rep = MockReputationClient::new(&env, &rep_id);
    client.set_reputation_policy(&rep_id, &50_i128);

    let exact = Address::generate(&env);
    rep.set_score(&exact, &50_i128);
    client.pay(&root(&client), &1_u64, &exact, &10_i128);
    assert_eq!(token.balance(&exact), 10);

    let below = Address::generate(&env);
    rep.set_score(&below, &49_i128);
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &below, &10_i128),
        Err(Ok(Error::BelowReputationThreshold))
    );
}

/// Direct pays and escrow releases fill the same daily allowance.
#[test]
fn pay_and_release_share_daily_limit() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    client.pay(&root(&client), &1_u64, &payee, &60_i128);
    let id = client.create_escrow(&root(&client), &2_u64, &payee, &40_i128, &SECONDS_PER_DAY);
    client.release_escrow(&id); // 60 + 40 == 100 — exactly at the limit
    assert_eq!(client.day_spent(), 100);
    assert_eq!(token.balance(&payee), 100);

    assert_eq!(
        client.try_pay(&root(&client), &3_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );
}

/// The daily limit must bound what the agent COMMITS, not only what it settles.
///
/// create_escrow checked the payee gate, the per-payment cap, the session cap and
/// the free balance — but never the rolling window, which was enforced only at
/// release. An agent on a 100/day limit could therefore lock the whole 500 balance
/// in open escrows while day_spent() still read 0, and since admin_withdraw only
/// reaches the FREE balance, the owner could not withdraw a unit of their own money.
#[test]
fn create_escrow_charges_the_daily_window() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    client.create_escrow(&root(&client), &1_u64, &payee, &100_i128, &SECONDS_PER_DAY);
    assert_eq!(client.day_spent(), 100); // committed value counts immediately
    assert_eq!(client.locked(), 100);

    // The allowance is gone: neither a second commitment nor a direct payment fits,
    // so the agent can never lock more than one day's worth of the owner's money.
    assert_eq!(
        client.try_create_escrow(&root(&client), &2_u64, &payee, &1_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::ExceedsDailyLimit))
    );
    assert_eq!(
        client.try_pay(&root(&client), &3_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );
}

/// Committed value is charged once, at commitment. Releasing moves money that was
/// already accounted for — charging again would spend the allowance twice for one
/// escrow, and would let a stale commitment block an unrelated payment days later.
#[test]
fn release_does_not_charge_the_window_twice() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &100_i128, &SECONDS_PER_DAY);
    assert_eq!(client.day_spent(), 100);

    client.release_escrow(&id);
    assert_eq!(client.day_spent(), 100); // still 100, not 200
    assert_eq!(token.balance(&payee), 100);
    assert_eq!(client.locked(), 0);
}

// --- M2: rolling 24h window ------------------------------------------------------

/// SECURITY.md C2 closure proof: spending the full limit just before UTC midnight
/// no longer allows another full limit just after it — the window rolls with time
/// instead of resetting at a calendar boundary.
#[test]
fn c2_day_boundary_no_longer_doubles() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 84_600); // 23:30 UTC
    client.pay(&root(&client), &1_u64, &payee, &100_i128);

    env.ledger().with_mut(|li| li.timestamp = 88_200); // 00:30 UTC, next calendar day
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );
    assert_eq!(client.day_spent(), 100); // the pre-midnight spend is still in the window
}

/// Buckets age out individually — the oldest spend frees capacity first.
#[test]
fn partial_window_drains_oldest_bucket_first() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    client.pay(&root(&client), &1_u64, &payee, &60_i128); // hour-0 bucket
    env.ledger().with_mut(|li| li.timestamp = 5 * 3_600);
    client.pay(&root(&client), &2_u64, &payee, &40_i128); // hour-5 bucket — window is now full
    assert_eq!(
        client.try_pay(&root(&client), &3_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );

    // At hour 25 the hour-0 bucket (60) drops out; only the hour-5 bucket (40) remains.
    env.ledger().with_mut(|li| li.timestamp = 25 * 3_600);
    assert_eq!(client.day_spent(), 40);
    client.pay(&root(&client), &4_u64, &payee, &60_i128);
    assert_eq!(
        client.try_pay(&root(&client), &5_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );
}

/// day_spent() spans calendar days — a late-night spend is still visible after
/// midnight (the view reports the rolling window, not a UTC-day counter).
#[test]
fn rolling_window_spans_calendar_days() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 84_600); // 23:30 UTC
    client.pay(&root(&client), &1_u64, &payee, &50_i128);

    env.ledger().with_mut(|li| li.timestamp = 90_000); // 01:00 UTC next day
    assert_eq!(client.day_spent(), 50);
}

/// The window must never be SHORTER than 24h.
///
/// Spend is charged to the bucket of the hour it lands in, so summing 24 buckets
/// released a spend made at the last second of an hour after 23h00m01s — a
/// compromised agent could spend 2x the daily limit inside one wall-clock day.
/// Summing 25 buckets makes the window 24-25h: conservative in the safe direction.
#[test]
fn window_never_frees_before_a_full_24h() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 3_599); // last second of hour 0
    client.pay(&root(&client), &1_u64, &payee, &100_i128);

    // Exactly 24h after the spend it must still be inside the window.
    env.ledger()
        .with_mut(|li| li.timestamp = 3_599 + SECONDS_PER_DAY);
    assert_eq!(client.day_spent(), 100);
    assert_eq!(
        client.try_pay(&root(&client), &2_u64, &payee, &1_i128),
        Err(Ok(Error::ExceedsDailyLimit))
    );

    // An hour later it has aged out and the allowance is whole again.
    env.ledger()
        .with_mut(|li| li.timestamp = 3_599 + SECONDS_PER_DAY + 3_600);
    assert_eq!(client.day_spent(), 0);
    client.pay(&root(&client), &3_u64, &payee, &100_i128);
}

// --- M2: lifecycle ----------------------------------------------------------------

/// Pause freezes every spending path: pay, create_escrow, release_escrow.
#[test]
fn pause_blocks_spending_paths() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);
    let id = client.create_escrow(&root(&client), &1_u64, &payee, &50_i128, &SECONDS_PER_DAY);

    client.set_paused(&true);
    assert!(client.is_paused());
    assert_eq!(client.try_pay(&root(&client), &2_u64, &payee, &10_i128), Err(Ok(Error::Paused)));
    assert_eq!(
        client.try_create_escrow(&root(&client), &3_u64, &payee, &10_i128, &SECONDS_PER_DAY),
        Err(Ok(Error::Paused))
    );
    assert_eq!(client.try_release_escrow(&id), Err(Ok(Error::Paused)));
}

/// Exit paths are never locked: refund, withdraw, and admin setters work while paused.
#[test]
fn pause_never_blocks_refund_and_withdraw() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);
    let id = client.create_escrow(&root(&client), &1_u64, &payee, &80_i128, &SECONDS_PER_DAY);

    client.set_paused(&true);

    let out = Address::generate(&env);
    client.admin_withdraw(&out, &100_i128); // free balance = 500 - 80 locked
    assert_eq!(token.balance(&out), 100);

    env.ledger().with_mut(|li| li.timestamp = SECONDS_PER_DAY);
    client.refund_escrow(&id);
    assert_eq!(client.locked(), 0);

    client.set_limits(&200_i128, &50_i128); // admin setters keep working too
}

/// Unpausing restores spending.
#[test]
fn unpause_restores_spending() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    client.set_paused(&true);
    assert_eq!(client.try_pay(&root(&client), &1_u64, &payee, &10_i128), Err(Ok(Error::Paused)));
    client.set_paused(&false);
    client.pay(&root(&client), &1_u64, &payee, &10_i128);
    assert_eq!(token.balance(&payee), 10);
}

/// Withdraw honors the escrow lock and rejects non-positive amounts.
#[test]
fn admin_withdraw_respects_locked_balance() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 500_i128);
    client.add_payee(&payee);
    client.create_escrow(&root(&client), &1_u64, &payee, &400_i128, &SECONDS_PER_DAY); // free = 100

    let out = Address::generate(&env);
    assert_eq!(
        client.try_admin_withdraw(&out, &200_i128),
        Err(Ok(Error::InsufficientFreeBalance))
    );
    assert_eq!(
        client.try_admin_withdraw(&out, &0_i128),
        Err(Ok(Error::InvalidAmount))
    );
    client.admin_withdraw(&out, &100_i128);
    assert_eq!(token.balance(&out), 100);
}

/// Withdraw is the owner's own money leaving with the owner's own signature —
/// it consumes no window allowance and needs no whitelisting.
#[test]
fn admin_withdraw_not_counted_in_window_or_payee_gate() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 100_i128, 100_i128);
    client.add_payee(&payee);

    let out = Address::generate(&env); // NOT whitelisted — and that's fine
    client.admin_withdraw(&out, &200_i128);
    assert_eq!(token.balance(&out), 200);
    assert_eq!(client.day_spent(), 0);

    client.pay(&root(&client), &1_u64, &payee, &100_i128); // the full allowance is still available
    assert_eq!(client.day_spent(), 100);
}

/// set_limits validates and applies immediately.
#[test]
fn set_limits_validates_and_applies() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    assert_eq!(
        client.try_set_limits(&100_i128, &200_i128), // per-task above daily
        Err(Ok(Error::InvalidLimits))
    );
    assert_eq!(
        client.try_set_limits(&0_i128, &0_i128),
        Err(Ok(Error::InvalidLimits))
    );

    client.set_limits(&50_i128, &30_i128);
    let cfg = client.get_config();
    assert_eq!(cfg.daily_limit, 50);
    assert_eq!(cfg.per_task_limit, 30);
    assert_eq!(
        client.try_pay(&root(&client), &1_u64, &payee, &40_i128), // over the NEW per-task limit
        Err(Ok(Error::ExceedsTaskLimit))
    );
    client.pay(&root(&client), &2_u64, &payee, &30_i128);
}


/// Every lifecycle mutation is admin-gated.
#[test]
fn lifecycle_fns_require_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    let out = Address::generate(&env);

    env.set_auths(&[]);
    assert!(client.try_set_paused(&true).is_err());
    assert!(client.try_admin_withdraw(&out, &10_i128).is_err());
    assert!(client.try_set_limits(&50_i128, &10_i128).is_err());
}

/// Escrow deadlines must be in the future — a past deadline would be an instant
/// no-op refund that still burns session budget.
#[test]
fn escrow_rejects_past_deadline() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 1_000);
    assert_eq!(
        client.try_create_escrow(&root(&client), &1_u64, &payee, &50_i128, &1_000_u64), // deadline == now
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(
        client.try_create_escrow(&root(&client), &1_u64, &payee, &50_i128, &500_u64), // deadline < now
        Err(Ok(Error::InvalidDeadline))
    );
    client.create_escrow(&root(&client), &1_u64, &payee, &50_i128, &2_000_u64); // future — fine
}

/// The admin can unilaterally cancel an open escrow: the lock returns to the free
/// balance, nobody gets paid, and no deadline is needed — the incident-response
/// path against a compromised agent locking up the treasury.
#[test]
fn admin_cancel_escrow_unlocks_without_paying() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 500_i128);
    client.add_payee(&payee);

    let id = client.create_escrow(&root(&client), &1_u64, &payee, &400_i128, &SECONDS_PER_DAY);
    assert_eq!(client.locked(), 400);

    client.admin_cancel_escrow(&id);
    assert_eq!(client.locked(), 0);
    assert_eq!(token.balance(&payee), 0); // nothing paid
    assert_eq!(client.balance(), 500); // funds stayed in the treasury
    assert!(client.get_escrow(&id).is_none());

    // The freed funds are immediately withdrawable by the owner.
    let out = Address::generate(&env);
    client.admin_withdraw(&out, &500_i128);
    assert_eq!(token.balance(&out), 500);
}

/// Cancel is admin-gated, works while paused, and surfaces EscrowNotFound.
#[test]
fn admin_cancel_works_while_paused_and_requires_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);
    let id = client.create_escrow(&root(&client), &1_u64, &payee, &60_i128, &SECONDS_PER_DAY);

    assert_eq!(
        client.try_admin_cancel_escrow(&999_u64),
        Err(Ok(Error::EscrowNotFound))
    );

    client.set_paused(&true);
    client.admin_cancel_escrow(&id); // exit paths never lock
    assert_eq!(client.locked(), 0);

    let id2_setup = || {
        client.set_paused(&false);
        let id2 = client.create_escrow(&root(&client), &2_u64, &payee, &10_i128, &SECONDS_PER_DAY);
        id2
    };
    let id2 = id2_setup();
    env.set_auths(&[]);
    assert!(client.try_admin_cancel_escrow(&id2).is_err()); // not without the admin
}

// --- M2: constructor validation ---------------------------------------------------

/// A treasury can never exist with a self-contradicting policy (C5 closure).
#[test]
#[should_panic]
fn constructor_rejects_per_task_above_daily() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    env.register(Treasury, (admin, sac.address(), 100_i128, 200_i128, 0_i128));
}

// --- v3.2: instance TTL, cancel-vs-session, fail-closed registry ------------------

/// Every mutation extends the instance storage TTL (via `bump_instance`) so a low-activity
/// treasury's core policy can't be archived out from under it — audit finding C3. Proven
/// here through set_paused; pay/create_escrow/etc. call the identical helper.
#[test]
fn mutation_extends_instance_ttl() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    let addr = client.address.clone();

    // The constructor already bumped the instance TTL to EXTEND_TO. Advance the ledger so
    // only a sliver of TTL remains — below the extend threshold…
    let ttl0 = env.as_contract(&addr, || env.storage().instance().get_ttl());
    env.ledger().with_mut(|li| li.sequence_number += ttl0 - 100);
    let ttl_before = env.as_contract(&addr, || env.storage().instance().get_ttl());
    assert!(ttl_before < INSTANCE_TTL_THRESHOLD);

    // …then a mutation must bump it back up toward EXTEND_TO.
    client.set_paused(&true);
    let ttl_after = env.as_contract(&addr, || env.storage().instance().get_ttl());
    assert!(ttl_after > ttl_before);
    assert!(ttl_after >= INSTANCE_TTL_EXTEND_TO - 1);
}


/// A reputation registry that traps when read — used to prove the treasury fails closed.
#[contract]
pub struct BrokenReputation;

#[contractimpl]
impl BrokenReputation {
    pub fn reputation_of(_env: Env, _agent: Address) -> i128 {
        panic!("registry unavailable");
    }
}

/// If the reputation registry is unreachable (its call traps), `pay` must fail closed —
/// the payment reverts and no funds move — rather than paying an unvetted payee.
#[test]
fn pay_fails_closed_when_registry_traps() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, token) = setup(&env, 1000_i128, 100_i128);

    let broken = env.register(BrokenReputation, ());
    client.set_reputation_policy(&broken, &1_i128);

    // A non-whitelisted payee forces the reputation path → the registry traps.
    let stranger = Address::generate(&env);
    assert!(client.try_pay(&root(&client), &1_u64, &stranger, &10_i128).is_err());
    assert_eq!(token.balance(&stranger), 0); // nothing paid
    assert_eq!(client.day_spent(), 0); // no spend recorded
}

// --- H1: the surface a compliance proof is checked against -----------------------
//
// `day_spent` is a ROLLING 24h figure — it answers "how much allowance is left right
// now", which changes every hour and so can never be the thing a proof commits to. An
// attestation needs a figure that is FINAL: the total for a closed calendar period,
// identical no matter when it is read. `period_spent` is that figure, folded out of
// the same hourly buckets the rolling window already keeps.

/// A period's total is the sum of its 24 hourly buckets, and it does not bleed into the
/// neighbouring day — the two periods are accounted separately and stay put.
#[test]
fn period_spent_sums_one_utc_day_and_stops_there() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, _token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 3_600); // day 0, 01:00
    client.pay(&root(&client), &1_u64, &payee, &50_i128);
    env.ledger().with_mut(|li| li.timestamp = 79_200); // day 0, 22:00
    client.pay(&root(&client), &2_u64, &payee, &30_i128);

    assert_eq!(client.period_spent(&0_u64), 80);

    env.ledger().with_mut(|li| li.timestamp = 90_000); // day 1, 01:00
    client.pay(&root(&client), &3_u64, &payee, &20_i128);

    // Day 0 is closed and immutable; day 1 carries only its own spend.
    assert_eq!(client.period_spent(&0_u64), 80);
    assert_eq!(client.period_spent(&1_u64), 20);
    // The rolling window still spans both days — the two figures answer different questions.
    assert_eq!(client.day_spent(), 100);
}

/// An escrow COMMITMENT is agent-moved value the moment it is locked, so it must land in
/// the period total. Otherwise an agent could lock the entire balance and then attest to
/// a period that reads as if nothing had happened.
#[test]
fn period_spent_counts_escrow_commitments_not_just_settled_pay() {
    let env = Env::default();
    env.mock_all_auths();
    let (payee, client, token) = setup(&env, 1000_i128, 100_i128);
    client.add_payee(&payee);

    env.ledger().with_mut(|li| li.timestamp = 3_600); // day 0
    client.create_escrow(&root(&client), &1_u64, &payee, &70_i128, &SECONDS_PER_DAY);

    assert_eq!(client.period_spent(&0_u64), 70); // charged at commitment time
    assert_eq!(token.balance(&payee), 0); // …while nothing has actually moved yet
}

/// A period nobody spent in reads zero rather than trapping — the verifier calls this for
/// arbitrary past periods and must get an answer, not a panic.
#[test]
fn period_spent_is_zero_for_an_untouched_period() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    assert_eq!(client.period_spent(&0_u64), 0);
    assert_eq!(client.period_spent(&9_999_u64), 0);
}

/// The whitelist root starts unset: a treasury that never declared one cannot have a proof
/// checked against it, and the verifier has to be able to see that.
#[test]
fn whitelist_root_starts_unset_and_round_trips() {
    let env = Env::default();
    env.mock_all_auths();
    let (_payee, client, _token) = setup(&env, 1000_i128, 100_i128);

    assert_eq!(client.whitelist_root(), None);

    let root = BytesN::from_array(&env, &[7_u8; 32]);
    client.set_whitelist_root(&root);
    assert_eq!(client.whitelist_root(), Some(root));
}

/// The root is the owner's policy statement, so only the admin may write it. If the agent
/// could set it, a compromised agent would choose the payee set its own proof is checked
/// against — destroying the binding this whole change exists to create.
#[test]
fn whitelist_root_is_admin_only() {
    let env = Env::default();

    let admin = Address::generate(&env);
    let agent = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();

    let id = env.register(
        Treasury,
        (admin.clone(), token_addr, 1000_i128, 100_i128, 0_i128),
    );
    let client = TreasuryClient::new(&env, &id);
    let root = BytesN::from_array(&env, &[7_u8; 32]);

    // Signed by the AGENT — the host must reject it.
    env.mock_auths(&[MockAuth {
        address: &agent,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "set_whitelist_root",
            args: (root.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_set_whitelist_root(&root).is_err());

    // The same call signed by the admin is accepted.
    env.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "set_whitelist_root",
            args: (root.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.set_whitelist_root(&root);
    assert_eq!(client.whitelist_root(), Some(root));
}
