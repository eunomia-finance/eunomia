#![cfg(test)]
//! v5: several agents with a budget each, payments held for approval (by amount, and for a
//! new payee), the second approver, and the lifetime fixes (L1, L2).

use super::*;
use crate::test::{MockReputation, MockReputationClient};
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, Val,
};

// 2026-10-19T12:00:00Z
const START: u64 = 1_792_411_200;
const DAY: u64 = 86_400;
const DAILY: i128 = 1_600;
const PER_PAYMENT: i128 = 100;
const FUNDED: i128 = 10_000;

struct W<'a> {
    env: &'a Env,
    id: Address,
    admin: Address,
    token: TokenClient<'a>,
    client: TreasuryClient<'a>,
}

fn world(env: &Env) -> W<'_> {
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = TokenClient::new(env, &sac.address());
    let id = env.register(
        Treasury,
        (admin.clone(), sac.address(), DAILY, PER_PAYMENT, 0_i128),
    );
    StellarAssetClient::new(env, &sac.address()).mint(&id, &FUNDED);
    W {
        env,
        client: TreasuryClient::new(env, &id),
        id,
        admin,
        token,
    }
}

fn approved(w: &W) -> Address {
    let p = Address::generate(w.env);
    w.client.add_payee(&p);
    p
}

/// A new agent with a 30-day budget of `limit`, free to pay any approved payee.
fn agent(w: &W, limit: i128) -> Address {
    let a = Address::generate(w.env);
    w.client
        .set_budget(&a, &(START + 30 * DAY), &limit, &vec![w.env]);
    a
}

fn later(env: &Env, seconds: u64) {
    env.ledger().with_mut(|li| li.timestamp += seconds);
}

fn spent(w: &W, agent: &Address) -> i128 {
    w.client.budget(agent).unwrap().spent
}

// ---- the vocabulary ----------------------------------------------------------------

/// Agents read refusals by number (eunomia-mcp maps them): the v4 codes keep their numbers
/// and the new ones are pinned.
#[test]
fn error_codes_are_stable() {
    assert_eq!(Error::ExceedsSessionLimit as u32, 10);
    assert_eq!(Error::PayeeOutsideTaskBudget as u32, 17);
    assert_eq!(Error::HoldNotFound as u32, 18);
    assert_eq!(Error::TooManyHolds as u32, 19);
    assert_eq!(Error::NotAuthorized as u32, 20);
    assert_eq!(Error::NoActiveBudget as u32, 21);
    assert_eq!(Error::TooManyAgents as u32, 22);
    assert_eq!(Error::HoldExpired as u32, 23);
}

/// A treasury nobody has configured behaves like a v4 one: nothing is ever held.
#[test]
fn approvals_are_off_until_the_owner_turns_them_on() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 1_000);
    let p = approved(&w);
    let asks = w.client.approval();
    assert!(!asks.ask_enabled && !asks.ask_new_payee);
    assert_eq!(w.client.pay(&a, &1, &p, &PER_PAYMENT), Payment::Paid);
    assert_eq!(
        w.client.try_pay(&a, &1, &Address::generate(&env), &1),
        Err(Ok(Error::PayeeNotWhitelisted))
    );
    assert_eq!(w.client.holds().len(), 0);
}

/// The struct reads as v4's did, and the field that was v4's "root agent" is the owner.
#[test]
fn the_only_key_without_a_budget_is_the_owners() {
    let env = Env::default();
    let w = world(&env);
    let cfg = w.client.get_config();
    assert_eq!(cfg.admin, w.admin);
    assert_eq!(cfg.agent, w.admin);
}

// ---- several agents, a budget each ---------------------------------------------------

/// Two agents pay from one treasury, each counted against its own budget.
#[test]
fn two_agents_spend_under_separate_budgets() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let research = agent(&w, 150);
    let ops = agent(&w, 500);

    w.client.pay(&research, &1, &p, &100);
    w.client.pay(&ops, &2, &p, &80);
    assert_eq!(spent(&w, &research), 100);
    assert_eq!(spent(&w, &ops), 80);
    assert_eq!(w.client.agents(), vec![&env, research.clone(), ops.clone()]);

    // One agent at its cap is refused; the other is not affected by it.
    assert_eq!(
        w.client.try_pay(&research, &1, &p, &51),
        Err(Ok(Error::ExceedsSessionLimit))
    );
    assert_eq!(w.client.pay(&ops, &2, &p, &51), Payment::Paid);
    assert_eq!(w.token.balance(&p), 231);
}

/// The treasury's own limits sit above every budget: two agents together cannot move more
/// in a day than the daily limit, whatever their budgets add up to.
#[test]
fn the_daily_limit_binds_across_agents() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 5_000);
    let b = agent(&w, 5_000);
    for _ in 0..8 {
        w.client.pay(&a, &1, &p, &100);
        w.client.pay(&b, &1, &p, &100);
    }
    assert_eq!(w.client.day_spent(), DAILY);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &1),
        Err(Ok(Error::ExceedsDailyLimit))
    );
    assert_eq!(
        w.client.try_pay(&b, &1, &p, &1),
        Err(Ok(Error::ExceedsDailyLimit))
    );
}

/// A key with no budget is nobody; a budget that ran out its time is no budget.
#[test]
fn no_budget_no_payment() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let stranger = Address::generate(&env);
    assert_eq!(
        w.client.try_pay(&stranger, &1, &p, &10),
        Err(Ok(Error::NoActiveBudget))
    );

    let a = Address::generate(&env);
    w.client.set_budget(&a, &(START + 3_600), &100, &vec![&env]);
    w.client.pay(&a, &1, &p, &10);
    later(&env, 3_600);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &10),
        Err(Ok(Error::NoActiveBudget))
    );
    assert_eq!(
        w.client
            .try_create_escrow(&a, &1, &p, &10, &(START + 2 * DAY)),
        Err(Ok(Error::NoActiveBudget))
    );
}

/// The owner pays beside the agents, inside the same treasury limits and on nobody's budget.
/// (In v4 a running Leash locked the root key out; in v5 that key is the owner, who can
/// withdraw anyway.)
#[test]
fn the_owner_pays_alongside_the_agents() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 300);
    w.client.pay(&a, &1, &p, &100);
    assert_eq!(w.client.pay(&w.admin, &9, &p, &100), Payment::Paid);
    assert_eq!(w.client.day_spent(), 200);
    assert_eq!(spent(&w, &a), 100); // the owner's payment is not on the agent's budget
    assert_eq!(
        w.client.try_pay(&w.admin, &9, &p, &101),
        Err(Ok(Error::ExceedsTaskLimit))
    );
}

/// Setting a budget again replaces it and starts its spend from zero; nobody else's moves.
#[test]
fn a_new_budget_replaces_only_that_agents() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 100);
    let b = agent(&w, 100);
    w.client.pay(&a, &1, &p, &60);
    w.client.pay(&b, &1, &p, &70);

    w.client.set_budget(&a, &(START + DAY), &40, &vec![&env]);
    let fresh = w.client.budget(&a).unwrap();
    assert_eq!((fresh.spent, fresh.limit, fresh.valid_until), (0, 40, START + DAY));
    assert_eq!(spent(&w, &b), 70);
    assert_eq!(w.client.agents().len(), 2); // replaced, not listed twice
}

/// A budget can name its payees: the agent pays those and nobody else, and each must still
/// be one the treasury accepts.
#[test]
fn a_budget_pays_only_the_payees_it_names() {
    let env = Env::default();
    let w = world(&env);
    let service = approved(&w);
    let other = approved(&w);
    let unapproved = Address::generate(&env);
    let a = Address::generate(&env);
    w.client.set_budget(
        &a,
        &(START + DAY),
        &500,
        &vec![&env, service.clone(), unapproved.clone()],
    );

    assert_eq!(w.client.pay(&a, &1, &service, &50), Payment::Paid);
    assert_eq!(
        w.client.try_pay(&a, &1, &other, &50),
        Err(Ok(Error::PayeeOutsideTaskBudget))
    );
    assert_eq!(
        w.client
            .try_create_escrow(&a, &1, &other, &50, &(START + 2 * DAY)),
        Err(Ok(Error::PayeeOutsideTaskBudget))
    );
    // Naming an address in a budget does not approve it.
    assert_eq!(
        w.client.try_pay(&a, &1, &unapproved, &50),
        Err(Ok(Error::PayeeNotWhitelisted))
    );
    // Another agent's budget names nobody, so it may pay any approved payee.
    let b = agent(&w, 500);
    assert_eq!(w.client.pay(&b, &1, &other, &50), Payment::Paid);
}

#[test]
fn set_budget_rejects_what_cannot_be_a_budget() {
    let env = Env::default();
    let w = world(&env);
    let a = Address::generate(&env);
    let none = vec![&env];
    assert_eq!(
        w.client.try_set_budget(&a, &(START + DAY), &0, &none),
        Err(Ok(Error::InvalidLimits))
    );
    assert_eq!(
        w.client.try_set_budget(&a, &START, &10, &none),
        Err(Ok(Error::InvalidLimits))
    );
    let mut many = vec![&env];
    for _ in 0..=MAX_TASK_PAYEES {
        many.push_back(Address::generate(&env));
    }
    assert_eq!(
        w.client.try_set_budget(&a, &(START + DAY), &10, &many),
        Err(Ok(Error::InvalidLimits))
    );
    // The owner has no budget and cannot be given one.
    assert_eq!(
        w.client.try_set_budget(&w.admin, &(START + DAY), &10, &none),
        Err(Ok(Error::InvalidLimits))
    );
    assert!(w.client.budget(&a).is_none());
    assert_eq!(w.client.agents().len(), 0);
}

/// At most MAX_AGENTS at once — and an agent whose time has run out gives its place up.
#[test]
fn the_agent_list_is_bounded_and_makes_room() {
    let env = Env::default();
    let w = world(&env);
    let short = Address::generate(&env);
    w.client.set_budget(&short, &(START + 60), &10, &vec![&env]);
    for _ in 1..MAX_AGENTS {
        agent(&w, 10);
    }
    assert_eq!(w.client.agents().len(), MAX_AGENTS);
    let one_more = Address::generate(&env);
    assert_eq!(
        w.client
            .try_set_budget(&one_more, &(START + DAY), &10, &vec![&env]),
        Err(Ok(Error::TooManyAgents))
    );
    // An agent already on the list can always be given a new budget.
    w.client.set_budget(&short, &(START + 120), &20, &vec![&env]);

    later(&env, 120);
    w.client
        .set_budget(&one_more, &(START + DAY), &10, &vec![&env]);
    let agents = w.client.agents();
    assert_eq!(agents.len(), MAX_AGENTS);
    assert!(agents.contains(&one_more) && !agents.contains(&short));
    assert!(w.client.budget(&short).is_none());
}

/// An agent that drops off the list because its time ran out takes its waiting payments
/// with it: giving the same key a budget again later does not bring an old question back
/// (sixth review).
#[test]
fn an_agent_that_is_dropped_takes_its_held_payments_with_it() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    w.client.set_approval(&true, &0, &false);
    let short = Address::generate(&env);
    w.client.set_budget(&short, &(START + 60), &500, &vec![&env]);
    assert_eq!(w.client.pay(&short, &1, &p, &50), Payment::Held(0));
    let staying = agent(&w, 500);
    assert_eq!(w.client.pay(&staying, &1, &p, &50), Payment::Held(1));
    for _ in 2..MAX_AGENTS {
        agent(&w, 10);
    }

    later(&env, 120); // `short` has run out; the list is full, so the next agent prunes it
    agent(&w, 10);
    assert!(w.client.get_hold(&0).is_none());
    assert_eq!(w.client.holds().len(), 1);

    w.client.revoke_budget(&staying); // make room for `short` to come back
    w.client
        .set_budget(&short, &(START + 30 * DAY), &500, &vec![&env]);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::HoldNotFound))
    );
    assert_eq!(w.token.balance(&p), 0);
}

/// Revoking is instant, takes the agent's waiting payments with it, and works while paused.
/// After `revoke_all` the owner is the only one who can move anything.
#[test]
fn revoke_stops_one_agent_or_all_of_them() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let b = agent(&w, 500);
    w.client.set_approval(&true, &10, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &50), Payment::Held(0));
    assert_eq!(w.client.pay(&b, &1, &p, &50), Payment::Held(1));

    w.client.set_paused(&true);
    w.client.revoke_budget(&a);
    w.client.set_paused(&false);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &5),
        Err(Ok(Error::NoActiveBudget))
    );
    assert_eq!(w.client.agents(), vec![&env, b.clone()]);
    assert!(w.client.get_hold(&0).is_none());
    assert_eq!(w.client.holds().len(), 1);
    assert_eq!(w.client.pay(&b, &1, &p, &5), Payment::Paid);

    w.client.revoke_all();
    assert_eq!(w.client.agents().len(), 0);
    assert_eq!(w.client.holds().len(), 0);
    assert!(w.client.get_hold(&1).is_none());
    assert_eq!(
        w.client.try_pay(&b, &1, &p, &5),
        Err(Ok(Error::NoActiveBudget))
    );
    assert_eq!(w.client.pay(&w.admin, &1, &p, &5), Payment::Paid);
}

/// An escrow is charged to the budget of the agent that committed it, and only that agent
/// (or the owner, by cancelling) can undo it.
#[test]
fn an_escrow_belongs_to_the_agent_that_committed_it() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 100);
    let id = w.client.create_escrow(&a, &1, &p, &70, &(START + DAY));
    assert_eq!(spent(&w, &a), 70);
    assert_eq!(w.client.get_escrow(&id).unwrap().agent, a);

    // The owner cancels: the lock returns, the agent's budget does not.
    w.client.admin_cancel_escrow(&id);
    assert_eq!(w.client.locked(), 0);
    assert_eq!(spent(&w, &a), 70);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &40),
        Err(Ok(Error::ExceedsSessionLimit))
    );

    // A refund is signed by the agent that committed the escrow, nobody else.
    let id = w.client.create_escrow(&a, &2, &p, &30, &(START + DAY));
    later(&env, DAY);
    let other = agent(&w, 100);
    env.mock_auths(&[MockAuth {
        address: &other,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name: "refund_escrow",
            args: (id,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.client.try_refund_escrow(&id).is_err());
    env.mock_auths(&[MockAuth {
        address: &a,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name: "refund_escrow",
            args: (id,).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    w.client.refund_escrow(&id);
    assert_eq!(w.client.locked(), 0);
}

// ---- approval by amount --------------------------------------------------------------

/// Under the threshold a payment goes without a prompt; above it, it waits — recorded,
/// with nothing moved and nothing charged.
#[test]
fn a_payment_above_the_threshold_is_held_not_paid() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    w.client.set_approval(&true, &20, &false);

    assert_eq!(w.client.pay(&a, &1, &p, &20), Payment::Paid); // at the threshold: no prompt
    assert_eq!(w.client.pay(&a, &7, &p, &21), Payment::Held(0));

    assert_eq!(w.token.balance(&p), 20);
    assert_eq!(w.client.balance(), FUNDED - 20);
    assert_eq!(w.client.day_spent(), 20);
    assert_eq!(spent(&w, &a), 20);
    assert_eq!(w.client.task_spent(&7), 0);

    let hold = w.client.get_hold(&0).unwrap();
    assert_eq!((hold.agent, hold.to, hold.amount, hold.task_id), (a.clone(), p, 21, 7));
    assert_eq!((hold.created, hold.expires, hold.new_payee), (START, START + HOLD_SECONDS, false));
    let open = w.client.holds();
    assert_eq!(open.len(), 1);
    assert_eq!((open.get_unchecked(0).id, open.get_unchecked(0).agent), (0, a));
}

/// The owner says yes once: that one payment goes, and it is charged to everything a
/// payment is charged to.
#[test]
fn the_owner_releases_a_held_payment() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    w.client.set_approval(&true, &20, &false);
    w.client.pay(&a, &7, &p, &60);

    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&p), 60);
    assert_eq!(w.client.day_spent(), 60);
    assert_eq!(w.client.month_spent(&w.client.this_month()), 60);
    assert_eq!(spent(&w, &a), 60);
    assert_eq!(w.client.task_spent(&7), 60);
    assert!(w.client.get_hold(&0).is_none());
    assert_eq!(w.client.holds().len(), 0);

    // One yes is for one payment: the same hold cannot be released twice, and the limits
    // did not move — the next payment above the threshold waits again.
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::HoldNotFound))
    );
    assert_eq!(w.client.pay(&a, &7, &p, &60), Payment::Held(1));
    assert_eq!(w.client.approval().ask_above, 20);
}

/// A no pays nothing. The owner can say it, and the agent can withdraw its own request.
#[test]
fn a_held_payment_can_be_declined() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let b = agent(&w, 500);
    w.client.set_approval(&true, &0, &false);
    w.client.pay(&a, &1, &p, &30);
    w.client.pay(&a, &1, &p, &40);

    w.client.decline_hold(&w.admin, &0);
    assert!(w.client.get_hold(&0).is_none());
    // Another agent is not the one that asked, and not the owner.
    assert_eq!(
        w.client.try_decline_hold(&b, &1),
        Err(Ok(Error::NotAuthorized))
    );
    w.client.decline_hold(&a, &1);
    assert_eq!(w.client.holds().len(), 0);
    assert_eq!(w.token.balance(&p), 0);
    assert_eq!(w.client.day_spent(), 0);
    assert_eq!(spent(&w, &a), 0);
    assert_eq!(
        w.client.try_decline_hold(&w.admin, &1),
        Err(Ok(Error::HoldNotFound))
    );
}

/// "Set to zero it asks every time."
#[test]
fn a_zero_threshold_asks_for_every_payment() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    w.client.set_approval(&true, &0, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &1), Payment::Held(0));
    assert_eq!(
        w.client.try_set_approval(&true, &-1, &false),
        Err(Ok(Error::InvalidLimits))
    );
    // Turned off again, the same payment goes.
    w.client.set_approval(&false, &0, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &1), Payment::Paid);
}

/// The threshold is on one payment, not on a sum. Several payments just under it are not
/// held; what bounds them is the agent's budget and the treasury's limits, as always
/// (sixth review: a known limit of the feature, pinned so it is not mistaken for more).
#[test]
fn the_threshold_is_per_payment_not_cumulative() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 120);
    w.client.set_approval(&true, &50, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &50), Payment::Paid);
    assert_eq!(w.client.pay(&a, &1, &p, &50), Payment::Paid);
    assert_eq!(w.client.holds().len(), 0);
    // The budget is what stops the third.
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &50),
        Err(Ok(Error::ExceedsSessionLimit))
    );
}

/// The threshold sits inside the limits. What a limit refuses is refused, never held:
/// an agent cannot turn a hard no into a question for the owner.
#[test]
fn a_refusal_is_never_turned_into_a_hold() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let capped = approved(&w);
    w.client.set_payee_cap(&capped, &30);
    w.client.set_approval(&true, &10, &true);
    let a = agent(&w, 150);

    assert_eq!(w.client.try_pay(&a, &1, &p, &0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &(PER_PAYMENT + 1)),
        Err(Ok(Error::ExceedsTaskLimit))
    );
    assert_eq!(
        w.client.try_pay(&a, &1, &capped, &31),
        Err(Ok(Error::ExceedsPayeeCap))
    );
    w.client.set_monthly_limit(&90);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &91),
        Err(Ok(Error::ExceedsMonthlyLimit))
    );
    w.client.set_monthly_limit(&0);
    w.client.set_paused(&true);
    assert_eq!(w.client.try_pay(&a, &1, &p, &50), Err(Ok(Error::Paused)));
    w.client.set_paused(&false);
    // The agent's own budget is a limit too.
    w.client.set_budget(&a, &(START + DAY), &40, &vec![&env]);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &41),
        Err(Ok(Error::ExceedsSessionLimit))
    );
    assert_eq!(w.client.holds().len(), 0);
}

/// An approval never lets through what the limits would refuse. Every limit is checked
/// again at the moment of release, and a release that fails leaves the hold in place.
#[test]
fn every_limit_is_checked_again_at_release() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 5_000);
    let b = agent(&w, 5_000);
    w.client.set_approval(&true, &50, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &100), Payment::Held(0));

    // While it waits, the day fills up with payments that needed no approval.
    for _ in 0..16 {
        w.client.pay(&b, &2, &p, &50);
        w.client.pay(&b, &2, &p, &50);
    }
    assert_eq!(w.client.day_spent(), DAILY);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::ExceedsDailyLimit))
    );
    assert!(w.client.get_hold(&0).is_some());

    // A day later the window is free, but the month is not — and then it is.
    later(&env, DAY + 3_600);
    w.client.set_monthly_limit(&1_650);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::ExceedsMonthlyLimit))
    );
    w.client.set_monthly_limit(&0);
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&p), DAILY + 100);
}

/// The payment is charged to the budget of the agent that asked, as it stands at release:
/// a budget that has shrunk, run out or been replaced counts as it is now.
#[test]
fn a_release_needs_the_asking_agents_live_budget() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    w.client.set_approval(&true, &10, &false);
    let a = Address::generate(&env);
    w.client.set_budget(&a, &(START + DAY), &100, &vec![&env]);
    assert_eq!(w.client.pay(&a, &1, &p, &80), Payment::Held(0));

    // The owner gives the agent a smaller budget meanwhile.
    w.client.set_budget(&a, &(START + DAY), &50, &vec![&env]);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::ExceedsSessionLimit))
    );
    // Its time runs out: nothing of it can be released any more.
    later(&env, DAY);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::NoActiveBudget))
    );
    assert_eq!(w.token.balance(&p), 0);
    w.client.decline_hold(&w.admin, &0);
}

/// A question goes stale: after seven days a held payment can only be declined, and it no
/// longer takes a live one's place.
#[test]
fn a_held_payment_expires() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 5_000);
    w.client.set_approval(&true, &10, &false);
    w.client.pay(&a, &1, &p, &50);
    w.client.pay(&a, &1, &p, &60);

    later(&env, HOLD_SECONDS - 1);
    w.client.approve_hold(&w.admin, &0, &false);
    later(&env, 1);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &1, &false),
        Err(Ok(Error::HoldExpired))
    );
    // Opening the next hold clears the stale one…
    assert_eq!(w.client.pay(&a, &1, &p, &70), Payment::Held(2));
    assert!(w.client.get_hold(&1).is_none());
    assert_eq!(w.client.holds().len(), 1);
    // …and a stale one can still be declined by hand.
    later(&env, HOLD_SECONDS);
    w.client.decline_hold(&w.admin, &2);
    assert_eq!(w.client.holds().len(), 0);
}

/// One agent cannot fill the owner's queue, and the queue itself is bounded.
#[test]
fn the_queue_of_held_payments_is_bounded() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    w.client.set_approval(&true, &0, &false);
    let mut agents = vec![&env];
    for _ in 0..(MAX_OPEN_HOLDS / MAX_HOLDS_PER_AGENT) {
        agents.push_back(agent(&w, 5_000));
    }
    for a in agents.iter() {
        for _ in 0..MAX_HOLDS_PER_AGENT {
            assert!(matches!(w.client.pay(&a, &1, &p, &5), Payment::Held(_)));
        }
        assert_eq!(
            w.client.try_pay(&a, &1, &p, &5),
            Err(Ok(Error::TooManyHolds))
        );
    }
    assert_eq!(w.client.holds().len(), MAX_OPEN_HOLDS);
    // A fifth agent finds the queue full, until the owner answers one.
    let late = agent(&w, 5_000);
    assert_eq!(
        w.client.try_pay(&late, &1, &p, &5),
        Err(Ok(Error::TooManyHolds))
    );
    w.client.decline_hold(&w.admin, &0);
    assert_eq!(w.client.pay(&late, &1, &p, &5), Payment::Held(MAX_OPEN_HOLDS as u64));
}

/// The owner is never asked to approve their own payment — and is refused, not asked, for an
/// address they have not approved: adding the payee, or withdrawing, is theirs to do.
#[test]
fn the_owner_is_not_asked_about_their_own_payment() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    w.client.set_approval(&true, &0, &true);
    assert_eq!(w.client.pay(&w.admin, &1, &p, &50), Payment::Paid);
    assert_eq!(
        w.client.try_pay(&w.admin, &1, &Address::generate(&env), &50),
        Err(Ok(Error::PayeeNotWhitelisted))
    );
    assert_eq!(w.client.holds().len(), 0);
}

/// Releasing is spending, so a pause stops it; declining is not, so it does not.
#[test]
fn a_pause_stops_releases_and_not_refusals() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    w.client.set_approval(&true, &0, &false);
    w.client.pay(&a, &1, &p, &10);
    w.client.pay(&a, &1, &p, &10);
    w.client.set_paused(&true);
    assert_eq!(
        w.client.try_approve_hold(&w.admin, &0, &false),
        Err(Ok(Error::Paused))
    );
    w.client.decline_hold(&a, &1);
    w.client.set_paused(&false);
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&p), 10);
}

// ---- a new payee -----------------------------------------------------------------------

/// The first payment to an address the owner has not approved waits for the owner. One yes
/// is for that payment alone: the address is not approved by it.
#[test]
fn a_payment_to_a_new_payee_waits_for_the_owner() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let shop = Address::generate(&env);
    w.client.set_approval(&false, &0, &true);

    assert_eq!(w.client.pay(&a, &3, &shop, &40), Payment::Held(0));
    assert!(w.client.get_hold(&0).unwrap().new_payee);
    assert_eq!(w.token.balance(&shop), 0);

    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&shop), 40);
    assert_eq!(spent(&w, &a), 40);
    assert!(!w.client.is_payee(&shop));
    // Not approved, so the next payment to it is a new payee's again.
    assert_eq!(w.client.pay(&a, &3, &shop, &5), Payment::Held(1));
}

/// …or the owner approves the address with the same signature, and from then on it is a
/// payee like any other.
#[test]
fn the_owner_can_approve_the_payee_with_the_payment() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let shop = Address::generate(&env);
    w.client.set_approval(&true, &50, &true);

    assert_eq!(w.client.pay(&a, &3, &shop, &40), Payment::Held(0));
    w.client.approve_hold(&w.admin, &0, &true);
    assert!(w.client.is_payee(&shop));
    assert_eq!(w.token.balance(&shop), 40);
    assert_eq!(w.client.pay(&a, &3, &shop, &40), Payment::Paid); // known, under the threshold
    assert_eq!(w.client.pay(&a, &3, &shop, &51), Payment::Held(1)); // known, above it
    assert!(!w.client.get_hold(&1).unwrap().new_payee);
}

/// A budget that names its payees is a hard scope: its agent cannot even ask about an
/// address outside it.
#[test]
fn a_named_budget_does_not_ask_about_other_payees() {
    let env = Env::default();
    let w = world(&env);
    let service = approved(&w);
    let a = Address::generate(&env);
    w.client
        .set_budget(&a, &(START + DAY), &500, &vec![&env, service.clone()]);
    w.client.set_approval(&false, &0, &true);
    assert_eq!(
        w.client.try_pay(&a, &1, &Address::generate(&env), &10),
        Err(Ok(Error::PayeeOutsideTaskBudget))
    );
    assert_eq!(w.client.holds().len(), 0);
}

/// With the reputation gate on, an address whose score is too low is a payee the treasury
/// does not accept, like any other: refused when the owner does not want to be asked (#5,
/// as in v4), held for the owner when they do — and the owner's it stays, even if the score
/// rises while the payment waits (sixth review).
#[test]
fn a_low_reputation_payee_is_the_owners_question_too() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    w.client.set_approver(&second);
    let registry = env.register(MockReputation, ());
    let scores = MockReputationClient::new(&env, &registry);
    w.client.set_reputation_policy(&registry, &50);
    let newcomer = Address::generate(&env);
    scores.set_score(&newcomer, &10);

    assert_eq!(
        w.client.try_pay(&a, &1, &newcomer, &40),
        Err(Ok(Error::BelowReputationThreshold))
    );
    w.client.set_approval(&false, &0, &true);
    assert_eq!(w.client.pay(&a, &1, &newcomer, &40), Payment::Held(0));

    // The score clears the gate while the payment waits. The agent could now pay the
    // address directly — but this held payment was the owner's to answer, and stays so.
    scores.set_score(&newcomer, &90);
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &false),
        Err(Ok(Error::NotAuthorized))
    );
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&newcomer), 40);
}

// ---- the second approver ---------------------------------------------------------------

/// The approver releases a held payment to a payee the owner approved, declines one, and
/// can pause — the three things a second person on a team is for.
#[test]
fn the_approver_answers_held_payments_and_can_pause() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    assert!(w.client.approver().is_none());
    w.client.set_approver(&second);
    assert_eq!(w.client.approver(), Some(second.clone()));
    w.client.set_approval(&true, &10, &false);

    w.client.pay(&a, &1, &p, &60);
    w.client.pay(&a, &1, &p, &70);
    w.client.approve_hold(&second, &0, &false);
    assert_eq!(w.token.balance(&p), 60);
    w.client.decline_hold(&second, &1);
    assert_eq!(w.client.holds().len(), 0);

    w.client.pause_by(&second);
    assert!(w.client.is_paused());
    assert_eq!(w.client.try_pay(&a, &1, &p, &5), Err(Ok(Error::Paused)));
}

/// What the approver cannot do, by the contract's own answer: send money to an address the
/// owner has not approved, release a payment that was held because its payee was new, or
/// approve an address.
#[test]
fn the_approver_cannot_reach_past_the_owners_payees() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    w.client.set_approver(&second);
    w.client.set_approval(&true, &10, &true);

    let shop = Address::generate(&env);
    assert_eq!(w.client.pay(&a, &1, &shop, &40), Payment::Held(0));
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &false),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &true),
        Err(Ok(Error::NotAuthorized))
    );
    // Even once the owner has approved the address: that held payment was put to the owner.
    w.client.add_payee(&shop);
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &false),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(w.token.balance(&shop), 0);

    // For an approved payee, "approve the payee" is still not the approver's flag to set…
    assert_eq!(w.client.pay(&a, &1, &p, &40), Payment::Held(1));
    assert_eq!(
        w.client.try_approve_hold(&second, &1, &true),
        Err(Ok(Error::NotAuthorized))
    );
    // …and a payee the owner removes while its payment waits is not approved any more.
    w.client.remove_payee(&p);
    assert_eq!(
        w.client.try_approve_hold(&second, &1, &false),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(w.token.balance(&p), 0);

    // The owner still can, for both.
    w.client.approve_hold(&w.admin, &0, &false);
    w.client.approve_hold(&w.admin, &1, &false);
    assert_eq!((w.token.balance(&shop), w.token.balance(&p)), (40, 40));
}

/// The approver has to be somebody else: not the owner, not an agent — and an agent cannot
/// be made out of the approver. The one who answers is never the one who asks (sixth review).
#[test]
fn the_approver_is_neither_the_owner_nor_an_agent() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    assert_eq!(w.client.try_set_approver(&a), Err(Ok(Error::InvalidLimits)));
    assert_eq!(
        w.client.try_set_approver(&w.admin),
        Err(Ok(Error::InvalidLimits))
    );
    assert!(w.client.approver().is_none());

    let second = Address::generate(&env);
    w.client.set_approver(&second);
    assert_eq!(
        w.client
            .try_set_budget(&second, &(START + DAY), &10, &vec![&env]),
        Err(Ok(Error::InvalidLimits))
    );
    assert_eq!(w.client.agents(), vec![&env, a]);
}

/// A stranger is nobody, and an approver the owner removed is a stranger.
#[test]
fn only_the_owner_and_the_approver_answer() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    let stranger = Address::generate(&env);
    w.client.set_approver(&second);
    w.client.set_approval(&true, &10, &false);
    w.client.pay(&a, &1, &p, &40);

    for who in [&stranger, &a] {
        assert_eq!(
            w.client.try_approve_hold(who, &0, &false),
            Err(Ok(Error::NotAuthorized))
        );
        assert_eq!(w.client.try_pause_by(who), Err(Ok(Error::NotAuthorized)));
    }
    assert_eq!(
        w.client.try_decline_hold(&stranger, &0),
        Err(Ok(Error::NotAuthorized))
    );

    w.client.clear_approver();
    assert!(w.client.approver().is_none());
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &false),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(w.client.try_pause_by(&second), Err(Ok(Error::NotAuthorized)));
    assert!(!w.client.is_paused());
    w.client.pause_by(&w.admin);
    assert!(w.client.is_paused());
}

/// An approver working with an agent moves no more than the limits allow: the release is
/// charged to the same counters and stops at the same ceilings.
#[test]
fn an_approver_and_an_agent_together_stay_inside_the_limits() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 250);
    let second = Address::generate(&env);
    w.client.set_approver(&second);
    w.client.set_approval(&true, &0, &false);

    // Three payments of 100 wait at once: each fits the budget of 250 on its own, and a
    // held payment charges nothing.
    let ids: [u64; 3] = core::array::from_fn(|_| match w.client.pay(&a, &1, &p, &100) {
        Payment::Held(id) => id,
        Payment::Paid => panic!("a zero threshold holds every payment"),
    });
    w.client.approve_hold(&second, &ids[0], &false);
    w.client.approve_hold(&second, &ids[1], &false);
    // The third release would take the agent past its budget, and is refused as the
    // payment itself would be.
    assert_eq!(
        w.client.try_approve_hold(&second, &ids[2], &false),
        Err(Ok(Error::ExceedsSessionLimit))
    );
    assert_eq!(w.token.balance(&p), 200);
    assert_eq!(spent(&w, &a), 200);
    // Asking again is no way round it: with the budget spent the request is refused
    // outright, not queued.
    w.client.decline_hold(&second, &ids[2]);
    assert_eq!(
        w.client.try_pay(&a, &1, &p, &100),
        Err(Ok(Error::ExceedsSessionLimit))
    );
}

// ---- who signs what ----------------------------------------------------------------------

/// One agent cannot spend another's budget: `pay` asks the agent it names to sign.
#[test]
fn an_agent_cannot_pay_in_anothers_name() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    let b = agent(&w, 500);
    env.mock_auths(&[MockAuth {
        address: &a,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name: "pay",
            args: (b.clone(), 1_u64, p.clone(), 10_i128).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.client.try_pay(&b, &1, &p, &10).is_err());
    // …and not the owner's standing either: naming the owner needs the owner's signature.
    env.mock_auths(&[MockAuth {
        address: &a,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name: "pay",
            args: (w.admin.clone(), 1_u64, p.clone(), 10_i128).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.client.try_pay(&w.admin, &1, &p, &10).is_err());
    assert_eq!(w.token.balance(&p), 0);
}

fn signs(w: &W, who: &Address, fn_name: &'static str, args: soroban_sdk::Vec<Val>) {
    w.env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name,
            args,
            sub_invokes: &[],
        },
    }]);
}

/// Every new setter is the owner's alone — an agent's signature on the very same call is
/// not enough, and neither is the approver's.
#[test]
fn the_new_setters_are_the_owners() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    let third = Address::generate(&env);
    w.client.set_approver(&second);
    let until = START + DAY;
    let none: soroban_sdk::Vec<Address> = vec![&env];

    for who in [&a, &second] {
        signs(&w, who, "set_budget", (a.clone(), until, 9_999_i128, none.clone()).into_val(&env));
        assert!(w.client.try_set_budget(&a, &until, &9_999, &none).is_err());
        signs(&w, who, "set_approval", (false, 0_i128, false).into_val(&env));
        assert!(w.client.try_set_approval(&false, &0, &false).is_err());
        signs(&w, who, "set_approver", (third.clone(),).into_val(&env));
        assert!(w.client.try_set_approver(&third).is_err());
        signs(&w, who, "clear_approver", ().into_val(&env));
        assert!(w.client.try_clear_approver().is_err());
        signs(&w, who, "revoke_budget", (a.clone(),).into_val(&env));
        assert!(w.client.try_revoke_budget(&a).is_err());
        signs(&w, who, "revoke_all", ().into_val(&env));
        assert!(w.client.try_revoke_all().is_err());
        // Stopping is the approver's too; starting again is not.
        signs(&w, who, "set_paused", (false,).into_val(&env));
        assert!(w.client.try_set_paused(&false).is_err());
    }
    assert_eq!(w.client.budget(&a).unwrap().limit, 500);
    assert_eq!(w.client.approver(), Some(second));

    // The owner's signature on exactly that call is.
    signs(&w, &w.admin, "set_approval", (true, 5_i128, true).into_val(&env));
    w.client.set_approval(&true, &5, &true);
    assert!(w.client.approval().ask_new_payee);
}

/// A release is signed over the hold's id and the "approve this payee" flag: a signature
/// for one cannot be used for the other.
#[test]
fn a_release_is_signed_for_one_hold_and_one_answer() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let shop = Address::generate(&env);
    w.client.set_approval(&false, &0, &true);
    w.client.pay(&a, &1, &shop, &40);
    w.client.pay(&a, &1, &shop, &50);

    // Signed: release hold 0 without approving the payee.
    signs(&w, &w.admin, "approve_hold", (w.admin.clone(), 0_u64, false).into_val(&env));
    assert!(w.client.try_approve_hold(&w.admin, &0, &true).is_err());
    assert!(w.client.try_approve_hold(&w.admin, &1, &false).is_err());
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&shop), 40);
    assert!(!w.client.is_payee(&shop));
}

// ---- what the chain is told ----------------------------------------------------------------

/// `paid` keeps the value v4 published — (payee, amount) — so what already reads it keeps
/// working, and now names the agent in its topics, so two agents can be told apart.
#[test]
fn a_payment_event_names_its_agent() {
    let env = Env::default();
    let w = world(&env);
    let p = approved(&w);
    let a = agent(&w, 500);
    w.client.pay(&a, &7, &p, &25);

    let topics: soroban_sdk::Vec<Val> = (symbol_short!("paid"), 7_u64, a.clone()).into_val(&env);
    let value: Val = (p.clone(), 25_i128).into_val(&env);
    assert_eq!(
        env.events().all().filter_by_contract(&w.id),
        vec![&env, (w.id.clone(), topics, value)]
    );
}

// ---- lifetimes: L1 and L2 --------------------------------------------------------------------

fn ttl(w: &W, key: &DataKey) -> u32 {
    w.env
        .as_contract(&w.id, || w.env.storage().persistent().get_ttl(key))
}

/// Mainnet's lifetimes: a new entry is born with about 120 days and may have at most about
/// 180. The SDK's test ledger is far more generous with the maximum and far stingier with
/// the minimum, which hides exactly the case L1 is about.
fn mainnet_lifetimes(env: &Env) {
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 2_073_600;
        li.max_entry_ttl = 3_110_400;
    });
}

/// What the owner writes once and may not touch for months — an approved payee, its cap, a
/// task's total — is given the longest lifetime the network grants on the write that
/// creates it (fourth review, L1). On mainnet's numbers, not the test ledger's: a rule that
/// only extended an entry "when little is left" passed here and did nothing there, because
/// a new entry already has more than little (sixth review).
#[test]
fn what_the_owner_wrote_is_kept_alive_from_the_first_write() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let max = env.storage().max_ttl();
    let p = approved(&w);
    w.client.set_payee_cap(&p, &500);
    let a = agent(&w, 500);
    w.client.pay(&a, &7, &p, &10);
    for key in [
        DataKey::Payee(p.clone()),
        DataKey::PayeeCap(p.clone()),
        DataKey::TaskSpent(7),
    ] {
        assert_eq!(ttl(&w, &key), max);
    }
}

/// …and again when it is used: a payment to a payee keeps its approval alive. Not on every
/// payment — an entry within a week of the maximum is left alone.
#[test]
fn a_payee_that_is_paid_stays_alive() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let max = env.storage().max_ttl();
    let p = approved(&w);
    let a = agent(&w, 500);

    env.ledger().with_mut(|li| li.sequence_number += 1_000);
    w.client.pay(&a, &1, &p, &10);
    assert_eq!(ttl(&w, &DataKey::Payee(p.clone())), max - 1_000); // inside the slack: untouched

    env.ledger()
        .with_mut(|li| li.sequence_number += KEEP_TTL_SLACK);
    w.client.pay(&a, &1, &p, &10);
    assert_eq!(ttl(&w, &DataKey::Payee(p.clone())), max);
}

/// `bump` is for a treasury nobody is using: anyone may extend it — its own entry included,
/// all the way — and it changes nothing.
#[test]
fn anyone_can_keep_a_quiet_treasury_alive() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let max = env.storage().max_ttl();
    let p = approved(&w);
    w.client.set_payee_cap(&p, &500);
    let a = agent(&w, 500);
    let escrow = w.client.create_escrow(&a, &1, &p, &10, &(START + DAY));
    let never_approved = Address::generate(&env);

    env.ledger().with_mut(|li| li.sequence_number += 400_000);
    let instance = || env.as_contract(&w.id, || env.storage().instance().get_ttl());
    assert!(instance() < max - 300_000);
    env.set_auths(&[]); // nobody signs anything
    w.client.bump(
        &vec![&env, p.clone(), never_approved.clone()],
        &vec![&env, escrow, 99],
    );
    assert_eq!(instance(), max);
    assert_eq!(ttl(&w, &DataKey::Payee(p.clone())), max);
    assert_eq!(ttl(&w, &DataKey::PayeeCap(p.clone())), max);
    assert_eq!(ttl(&w, &DataKey::EscrowEntry(escrow)), max);
    // It cannot make an entry that is not there.
    assert!(!w.client.is_payee(&never_approved));
    assert!(w.client.get_escrow(&99).is_none());

    let mut too_many = vec![&env];
    for _ in 0..=MAX_BUMP {
        too_many.push_back(Address::generate(&env));
    }
    assert_eq!(
        w.client.try_bump(&too_many, &vec![&env]),
        Err(Ok(Error::InvalidLimits))
    );
}

/// An escrow's deadline can be as far out as the network keeps an entry alive, less a week,
/// and not a second further: v4 asked for the lifetime anyway and trapped (fourth review,
/// L2); v5 refuses by name, and an escrow it accepts outlives its deadline.
#[test]
fn an_escrow_never_asks_for_more_lifetime_than_there_is() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let p = approved(&w);
    let a = Address::generate(&env);
    let max = env.storage().max_ttl() as u64;
    let furthest = START + (max - LEDGERS_PER_WEEK as u64) * SECONDS_PER_LEDGER;
    w.client
        .set_budget(&a, &(furthest + 10 * DAY), &500, &vec![&env]);

    assert_eq!(
        w.client
            .try_create_escrow(&a, &1, &p, &10, &(furthest + SECONDS_PER_LEDGER)),
        Err(Ok(Error::InvalidDeadline))
    );
    let id = w.client.create_escrow(&a, &1, &p, &10, &furthest);
    assert_eq!(ttl(&w, &DataKey::EscrowEntry(id)) as u64, max);

    // A short one keeps the lifetime it was born with, which is already past its deadline
    // and a week: nothing is ever shortened.
    let short = w.client.create_escrow(&a, &1, &p, &10, &(START + DAY));
    assert!(ttl(&w, &DataKey::EscrowEntry(short)) as u64 >= DAY / SECONDS_PER_LEDGER + LEDGERS_PER_WEEK as u64);
}

/// A budget far longer than the network keeps an entry alive is still accepted — its entry
/// is given what the network grants and extended each time the agent pays.
#[test]
fn a_long_budget_does_not_trap() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let p = approved(&w);
    let a = Address::generate(&env);
    let max = env.storage().max_ttl();
    w.client
        .set_budget(&a, &(START + 3 * 365 * DAY), &500, &vec![&env]);
    assert_eq!(ttl(&w, &DataKey::Budget(a.clone())), max);
    env.ledger().with_mut(|li| li.sequence_number += 100_000);
    w.client.pay(&a, &1, &p, &10);
    assert_eq!(ttl(&w, &DataKey::Budget(a.clone())), max);
}

// ---- found while the review package was written (sixth review, S13–S15) -------------------

/// The approver's list is the owner's list. An address the reputation gate admits is good
/// enough for an agent's payment, but it is not an address the owner approved — so a payment
/// to it that was held for its amount is the owner's to release, not the approver's.
#[test]
fn the_approver_does_not_release_to_an_address_only_the_gate_admits() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let second = Address::generate(&env);
    w.client.set_approver(&second);
    let registry = env.register(MockReputation, ());
    let scores = MockReputationClient::new(&env, &registry);
    w.client.set_reputation_policy(&registry, &50);
    let reputable = Address::generate(&env);
    scores.set_score(&reputable, &90);
    w.client.set_approval(&true, &50, &false);

    // Under the threshold the gate is enough: paid without a question.
    assert_eq!(w.client.pay(&a, &1, &reputable, &40), Payment::Paid);
    // Over it the payment waits — and it is not the approver's to answer.
    assert_eq!(w.client.pay(&a, &1, &reputable, &80), Payment::Held(0));
    assert!(!w.client.get_hold(&0).unwrap().new_payee);
    assert_eq!(
        w.client.try_approve_hold(&second, &0, &false),
        Err(Ok(Error::NotAuthorized))
    );
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.token.balance(&reputable), 120);
}

/// A release asks the reputation registry nothing. One that stops answering after a payment
/// was held cannot keep the approver from releasing to an approved payee, nor the owner from
/// releasing to anyone.
#[test]
fn a_registry_that_stops_answering_cannot_block_a_release() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let p = approved(&w);
    let second = Address::generate(&env);
    w.client.set_approver(&second);
    let registry = env.register(MockReputation, ());
    let scores = MockReputationClient::new(&env, &registry);
    w.client.set_reputation_policy(&registry, &50);
    let reputable = Address::generate(&env);
    scores.set_score(&reputable, &90);
    w.client.set_approval(&true, &50, &false);
    assert_eq!(w.client.pay(&a, &1, &p, &80), Payment::Held(0));
    assert_eq!(w.client.pay(&a, &1, &reputable, &80), Payment::Held(1));

    let broken = env.register(crate::test::BrokenReputation, ());
    w.client.set_reputation_policy(&broken, &50);

    w.client.approve_hold(&second, &0, &false);
    w.client.approve_hold(&w.admin, &1, &false);
    assert_eq!(w.token.balance(&p), 80);
    assert_eq!(w.token.balance(&reputable), 80);
}

/// A held payment is charged when it is released, to the month it is released in: one asked
/// for at the end of October and answered in November counts against November.
#[test]
fn a_payment_released_in_a_later_month_is_charged_to_that_month() {
    let env = Env::default();
    let w = world(&env);
    let a = agent(&w, 500);
    let p = approved(&w);
    w.client.set_approval(&true, &50, &false);
    later(&env, 9 * DAY); // 28 October
    let october = w.client.this_month();
    assert_eq!(w.client.pay(&a, &1, &p, &80), Payment::Held(0));
    later(&env, 5 * DAY); // 2 November
    let november = w.client.this_month();
    assert_eq!(november, october + 1);
    w.client.approve_hold(&w.admin, &0, &false);
    assert_eq!(w.client.month_spent(&october), 0);
    assert_eq!(w.client.month_spent(&november), 80);
    assert_eq!(w.client.payee_spent(&p, &november), 80);
}

/// Money can always come in: a paused treasury still takes a deposit.
#[test]
fn a_deposit_goes_in_while_paused() {
    let env = Env::default();
    let w = world(&env);
    let giver = Address::generate(&env);
    StellarAssetClient::new(&env, &w.token.address).mint(&giver, &300);
    w.client.set_paused(&true);
    w.client.deposit(&giver, &300);
    assert_eq!(w.client.balance(), FUNDED + 300);
}

/// A payee's cap is kept alive by the payments it governs, as its approval is: a cap written
/// once and never touched again is not the entry that lapses under a payee still being paid.
#[test]
fn a_cap_is_kept_alive_by_the_payments_it_governs() {
    let env = Env::default();
    mainnet_lifetimes(&env);
    let w = world(&env);
    let max = env.storage().max_ttl();
    let p = approved(&w);
    w.client.set_payee_cap(&p, &500);
    let a = agent(&w, 500);
    assert_eq!(ttl(&w, &DataKey::PayeeCap(p.clone())), max);

    env.ledger()
        .with_mut(|li| li.sequence_number += KEEP_TTL_SLACK + 1_000);
    w.client.pay(&a, &1, &p, &10);
    assert_eq!(ttl(&w, &DataKey::PayeeCap(p.clone())), max);
}

/// An agent whose budget has run out is still an agent until the owner takes it off the
/// list, and still cannot be made the approver.
#[test]
fn an_agent_with_an_expired_budget_is_still_not_an_approver() {
    let env = Env::default();
    let w = world(&env);
    let a = Address::generate(&env);
    w.client.set_budget(&a, &(START + DAY), &100, &vec![&env]);
    later(&env, 2 * DAY);
    assert!(w.client.agents().contains(&a));
    assert_eq!(
        w.client.try_set_approver(&a),
        Err(Ok(Error::InvalidLimits))
    );
}
