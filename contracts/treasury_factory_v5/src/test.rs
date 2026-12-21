#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    contracttype,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, Symbol,
};

// The treasury this factory instantiates: the v5 wasm, vendored so the test needs no
// toolchain step (CI runs `cargo test --workspace` alone). The hash check below is what
// keeps the fixture honest — it must be the code users actually get. Rebuild it with
// `stellar contract build --package treasury_v5` and copy
// `target/wasm32v1-none/release/treasury_v5.wasm` here whenever the treasury changes.
const TREASURY_WASM: &[u8] = include_bytes!("../fixtures/treasury_v5.wasm");
const TREASURY_V5_HASH: [u8; 32] = [
    0x38, 0x33, 0xfe, 0x3a, 0x4a, 0x6d, 0x78, 0x1d, 0x68, 0x8b, 0xff, 0xe2, 0xf0, 0x43, 0x3c, 0xe8,
    0x62, 0x92, 0x2a, 0xf5, 0x3d, 0xab, 0xbd, 0x54, 0x70, 0xb6, 0x23, 0x48, 0xb1, 0x74, 0xaf, 0x67,
];
const REGISTRY_WASM: &[u8] = include_bytes!("../fixtures/treasury_registry.wasm");

/// The treasury's own types, mirrored for reads (same field names and order = same XDR map).
#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    pub admin: Address,
    pub agent: Address,
    pub token: Address,
    pub daily_limit: i128,
    pub per_task_limit: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Budget {
    pub valid_until: u64,
    pub limit: i128,
    pub spent: i128,
    pub payees: soroban_sdk::Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Approval {
    pub ask_enabled: bool,
    pub ask_above: i128,
    pub ask_new_payee: bool,
}

struct World<'a> {
    env: &'a Env,
    owner: Address,
    token: Address,
    token_client: TokenClient<'a>,
    /// A second accepted token, with a cap of its own.
    other: Address,
    registry: Address,
    factory: TreasuryFactoryClient<'a>,
}

const NOW: u64 = 1_800_000_000;
const OWNER_START: i128 = 1_000_000_000;
/// The beta bound the factory under test pins on every treasury of `token`.
const DEPOSIT_CAP: i128 = 500_000_000;
/// ...and on every treasury of `other`: higher, so a test can tell the two apart.
const OTHER_CAP: i128 = 800_000_000;

/// A fresh SAC with `OWNER_START` minted to `owner`. Needs `mock_all_auths`.
fn minted_token(env: &Env, owner: &Address) -> Address {
    let token = env.register_stellar_asset_contract_v2(owner.clone()).address();
    StellarAssetClient::new(env, &token).mint(owner, &OWNER_START);
    token
}

fn treasury_wasm(env: &Env) -> BytesN<32> {
    let hash = env.deployer().upload_contract_wasm(TREASURY_WASM);
    assert_eq!(
        hash,
        BytesN::from_array(env, &TREASURY_V5_HASH),
        "fixture is not the v5 treasury this test pins"
    );
    hash
}

/// Needs `env.mock_all_auths()` first: the mint is admin-signed.
fn world(env: &Env) -> World<'_> {
    env.ledger().set_timestamp(NOW);
    let owner = Address::generate(env);
    let token = minted_token(env, &owner);
    let other = minted_token(env, &owner);

    let registry = env.register(REGISTRY_WASM, ());
    let caps = vec![
        env,
        TokenCap { token: token.clone(), cap: DEPOSIT_CAP },
        TokenCap { token: other.clone(), cap: OTHER_CAP },
    ];
    let factory_id = env.register(TreasuryFactory, (treasury_wasm(env), registry.clone(), caps));

    World {
        env,
        owner,
        token: token.clone(),
        token_client: TokenClient::new(env, &token),
        other,
        registry,
        factory: TreasuryFactoryClient::new(env, &factory_id),
    }
}

fn budget(env: &Env, limit: i128) -> AgentBudget {
    AgentBudget {
        agent: Address::generate(env),
        valid_until: NOW + 86_400,
        limit,
        payees: soroban_sdk::Vec::new(env),
    }
}

/// A plain setup: one approved payee, no agent, no approvals, as funded and registered as
/// the test asks.
fn setup(w: &World, fund: i128, register: bool) -> Setup {
    Setup {
        owner: w.owner.clone(),
        token: w.token.clone(),
        daily_limit: 1_000_000_000,
        per_task_limit: 100_000_000,
        monthly_limit: 0,
        payees: vec![w.env, Address::generate(w.env)],
        payee_caps: soroban_sdk::Vec::new(w.env),
        budgets: soroban_sdk::Vec::new(w.env),
        ask_enabled: false,
        ask_above: 0,
        ask_new_payee: false,
        approver: soroban_sdk::Vec::new(w.env),
        fund,
        register,
        salt: BytesN::from_array(w.env, &[7u8; 32]),
    }
}

/// Reads on the created treasury, through its real (wasm) interface.
fn read<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(
    env: &Env,
    contract: &Address,
    fn_name: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) -> T {
    env.invoke_contract(contract, &Symbol::new(env, fn_name), args)
}

fn owned_by(env: &Env, registry: &Address, owner: &Address) -> soroban_sdk::Vec<Address> {
    read(env, registry, "treasuries_of", vec![env, owner.into_val(env)])
}

#[test]
fn create_deploys_configures_funds_and_registers_in_one_call() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let research = budget(&env, 300_000_000);
    let mut ops = budget(&env, 50_000_000);
    let mut s = setup(&w, 200_000_000, true);
    let payee = s.payees.get(0).unwrap();
    ops.payees.push_back(payee.clone());
    s.budgets = vec![&env, research.clone(), ops.clone()];
    s.ask_enabled = true;
    s.ask_above = 20_000_000;
    s.ask_new_payee = true;
    let second = Address::generate(&env);
    s.approver = vec![&env, second.clone()];

    let treasury = w.factory.create(&s);

    let cfg: Config = read(&env, &treasury, "get_config", vec![&env]);
    assert_eq!(cfg.admin, w.owner);
    assert_eq!(cfg.agent, w.owner);
    assert_eq!(cfg.token, w.token);
    assert_eq!(cfg.daily_limit, 1_000_000_000);
    assert_eq!(cfg.per_task_limit, 100_000_000);
    let version: u32 = read(&env, &treasury, "version", vec![&env]);
    assert_eq!(version, 5);

    let allowed: bool = read(&env, &treasury, "is_payee", vec![&env, payee.into_val(&env)]);
    assert!(allowed);
    let stranger: bool =
        read(&env, &treasury, "is_payee", vec![&env, Address::generate(&env).into_val(&env)]);
    assert!(!stranger);

    // Two agents from the first ledger, each with the budget it was given.
    let agents: soroban_sdk::Vec<Address> = read(&env, &treasury, "agents", vec![&env]);
    assert_eq!(agents, vec![&env, research.agent.clone(), ops.agent.clone()]);
    let b: Option<Budget> =
        read(&env, &treasury, "budget", vec![&env, research.agent.into_val(&env)]);
    let b = b.expect("budget set");
    assert_eq!((b.valid_until, b.limit, b.spent, b.payees.len()), (NOW + 86_400, 300_000_000, 0, 0));
    let b: Option<Budget> = read(&env, &treasury, "budget", vec![&env, ops.agent.into_val(&env)]);
    assert_eq!(b.expect("budget set").payees, vec![&env, payee]);

    let asks: Approval = read(&env, &treasury, "approval", vec![&env]);
    assert!(asks.ask_enabled && asks.ask_new_payee);
    assert_eq!(asks.ask_above, 20_000_000);
    let approver: Option<Address> = read(&env, &treasury, "approver", vec![&env]);
    assert_eq!(approver, Some(second));

    assert_eq!(w.token_client.balance(&treasury), 200_000_000);
    assert_eq!(w.token_client.balance(&w.owner), OWNER_START - 200_000_000);

    let owned = owned_by(&env, &w.registry, &w.owner);
    assert_eq!(owned.len(), 1);
    assert_eq!(owned.get(0).unwrap(), treasury);
}

/// The whole point: the owner authorises ONE root invocation; everything else hangs off it.
#[test]
fn the_owner_authorises_exactly_one_root_invocation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 200_000_000, true);
    s.budgets = vec![&env, budget(&env, 300_000_000), budget(&env, 50_000_000)];
    s.ask_enabled = true;
    s.ask_above = 20_000_000;
    s.approver = vec![&env, Address::generate(&env)];
    w.factory.create(&s);

    let owner_roots: std::vec::Vec<AuthorizedInvocation> = env
        .auths()
        .into_iter()
        .filter(|(who, _)| *who == w.owner)
        .map(|(_, inv)| inv)
        .collect();
    assert_eq!(owner_roots.len(), 1, "one signature for the whole setup");
    let root = &owner_roots[0];
    match &root.function {
        AuthorizedFunction::Contract((contract, name, _)) => {
            assert_eq!(contract, &w.factory.address);
            assert_eq!(name, &Symbol::new(&env, "create"));
        }
        other => panic!("unexpected root: {:?}", other),
    }
    // payee, two budgets, approval, approver, funding deposit, registry — all children of
    // that one root
    let names: std::vec::Vec<Symbol> = root
        .sub_invocations
        .iter()
        .map(|i| match &i.function {
            AuthorizedFunction::Contract((_, name, _)) => name.clone(),
            other => panic!("unexpected child: {:?}", other),
        })
        .collect();
    assert_eq!(names.len(), 7, "{:?}", names);
    for expected in ["add_payee", "set_budget", "set_approval", "set_approver", "deposit", "register"] {
        assert!(names.contains(&Symbol::new(&env, expected)), "missing {expected}");
    }
    let budgets = names.iter().filter(|n| **n == Symbol::new(&env, "set_budget")).count();
    assert_eq!(budgets, 2);
}

#[test]
fn optional_parts_are_skipped_when_not_asked_for() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let s = setup(&w, 0, false);

    let treasury = w.factory.create(&s);
    // The payee only: nothing the owner did not ask for was signed for.
    let root = env.auths().into_iter().find(|(who, _)| *who == w.owner).unwrap().1;
    assert_eq!(root.sub_invocations.len(), 1);

    let agents: soroban_sdk::Vec<Address> = read(&env, &treasury, "agents", vec![&env]);
    assert_eq!(agents.len(), 0);
    let asks: Approval = read(&env, &treasury, "approval", vec![&env]);
    assert!(!asks.ask_enabled && !asks.ask_new_payee);
    let approver: Option<Address> = read(&env, &treasury, "approver", vec![&env]);
    assert!(approver.is_none());
    assert_eq!(w.token_client.balance(&treasury), 0);
    assert_eq!(w.token_client.balance(&w.owner), OWNER_START);
    assert_eq!(owned_by(&env, &w.registry, &w.owner).len(), 0);
}

#[test]
fn create_requires_the_owner_signature() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let s = setup(&w, 0, false);
    env.set_auths(&[]);
    assert!(w.factory.try_create(&s).is_err());
}

#[test]
#[should_panic]
fn an_incoherent_policy_fails_the_whole_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.per_task_limit = s.daily_limit + 1; // per-payment above daily: the treasury refuses it
    w.factory.create(&s);
}

#[test]
fn an_invalid_budget_aborts_everything_including_funding() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut expired = budget(&env, 1);
    expired.valid_until = NOW - 1;
    let mut s = setup(&w, 200_000_000, true);
    s.budgets = vec![&env, budget(&env, 10), expired];

    assert!(w.factory.try_create(&s).is_err());
    // nothing moved, nothing registered
    assert_eq!(w.token_client.balance(&w.owner), OWNER_START);
    assert_eq!(owned_by(&env, &w.registry, &w.owner).len(), 0);
}

/// The treasury bounds how many agents it keeps; a setup that asks for more is refused as
/// a whole, like any other part of it the treasury will not take.
#[test]
fn more_agents_than_a_treasury_keeps_aborts_the_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, true);
    for _ in 0..9 {
        s.budgets.push_back(budget(&env, 10));
    }
    assert!(w.factory.try_create(&s).is_err());
    assert_eq!(owned_by(&env, &w.registry, &w.owner).len(), 0);

    s.budgets.pop_back();
    let treasury = w.factory.create(&s);
    let agents: soroban_sdk::Vec<Address> = read(&env, &treasury, "agents", vec![&env]);
    assert_eq!(agents.len(), 8);
}

#[test]
#[should_panic(expected = "at most one approver")]
fn a_treasury_has_at_most_one_second_approver() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.approver = vec![&env, Address::generate(&env), Address::generate(&env)];
    w.factory.create(&s);
}

/// The treasury wants its approver to be somebody else — not the owner, not one of the
/// agents — and a setup that says otherwise is refused as a whole.
#[test]
fn an_approver_that_is_the_owner_or_an_agent_aborts_the_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 100_000_000, true);
    let worker = budget(&env, 10);
    s.budgets = vec![&env, worker.clone()];

    s.approver = vec![&env, worker.agent];
    assert!(w.factory.try_create(&s).is_err());
    s.approver = vec![&env, w.owner.clone()];
    assert!(w.factory.try_create(&s).is_err());
    assert_eq!(w.token_client.balance(&w.owner), OWNER_START);
    assert_eq!(owned_by(&env, &w.registry, &w.owner).len(), 0);

    s.approver = vec![&env, Address::generate(&env)];
    w.factory.create(&s);
}

#[test]
#[should_panic]
fn a_negative_threshold_fails_the_whole_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.ask_enabled = true;
    s.ask_above = -1;
    w.factory.create(&s);
}

#[test]
fn two_treasuries_need_two_salts() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let a = w.factory.create(&setup(&w, 0, false));
    let mut s2 = setup(&w, 0, false);
    s2.salt = BytesN::from_array(&env, &[8u8; 32]);
    let b = w.factory.create(&s2);
    assert_ne!(a, b);
    assert!(w.factory.try_create(&setup(&w, 0, false)).is_err(), "same salt twice");
}

// ---- L4: the address belongs to the owner ---------------------------------------------

/// The address is arithmetic anyone can do before the treasury exists: the network, the
/// factory, and `sha256(owner ‖ salt)`. The app does it in the browser, because an agent
/// connected during setup is given the treasury's id before the owner signs
/// (`web/src/lib/createTreasury.ts`, `predictTreasuryIdV5`, whose test pins this same vector).
/// If the two ever disagree, that agent holds a key for a treasury that does not exist.
#[test]
fn the_address_is_the_arithmetic_the_app_does() {
    use soroban_sdk::Bytes;
    let env = Env::default();
    env.mock_all_auths();
    let passphrase = Bytes::from_slice(&env, b"Public Global Stellar Network ; September 2015");
    env.ledger().set_network_id(env.crypto().sha256(&passphrase).to_array());

    let owner = Address::from_str(&env, "GB4GJNEZ6KLZNU3TE2CHQFNPOEQL5SHPQ246OMRZRLKVVQNLZCDX2QXZ");
    let wallet = Address::from_str(&env, "CAZTJX3ZOVELKZQKUN75G6TIKEOY7YCOQMXTPJZBMAIKWNG2XO47QTKD");
    let token = minted_token(&env, &Address::generate(&env));
    let registry = env.register(REGISTRY_WASM, ());
    let caps = vec![&env, TokenCap { token, cap: DEPOSIT_CAP }];
    let at = Address::from_str(&env, "CBQHNAXSI55GX2GN6D67GK7BHVPSLJUGZQEU7WJ5LKR5PNUCGLIMAO4K");
    env.register_at(&at, TreasuryFactory, (treasury_wasm(&env), registry, caps));
    let factory = TreasuryFactoryClient::new(&env, &at);

    let salt = BytesN::from_array(&env, &[7u8; 32]);
    assert_eq!(
        factory.treasury_address(&owner, &salt),
        Address::from_str(&env, "CAULYEYWPQTFAHMP3RRCQT7U4YDIH3WP4XH2LHMNXIKIEMSWKF54RPZ7"),
        "an account owner"
    );
    assert_eq!(
        factory.treasury_address(&wallet, &salt),
        Address::from_str(&env, "CB4GR7YFC3JWROFFLU7TQGRHYI5N4IJ422FCE6GJKRXFWMY24QZBXRZU"),
        "a smart-wallet owner"
    );
}

/// Somebody who sees a salt and uses it first gets a treasury somewhere else: the owner's
/// own `create` with that salt still succeeds, at the address it was always going to have.
#[test]
fn a_salt_taken_by_someone_else_does_not_take_the_owners_address() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let s = setup(&w, 0, false);
    let promised = w.factory.treasury_address(&w.owner, &s.salt);

    let squatter = Address::generate(&env);
    let mut theirs = setup(&w, 0, false);
    theirs.owner = squatter.clone();
    let taken = w.factory.create(&theirs); // same salt, another owner, first
    assert_ne!(taken, promised);
    assert_eq!(taken, w.factory.treasury_address(&squatter, &s.salt));

    let mine = w.factory.create(&s);
    assert_eq!(mine, promised);
    let cfg: Config = read(&env, &mine, "get_config", vec![&env]);
    assert_eq!(cfg.admin, w.owner);
    let cfg: Config = read(&env, &taken, "get_config", vec![&env]);
    assert_eq!(cfg.admin, squatter);
}

#[test]
fn the_factory_reports_what_it_instantiates() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    assert_eq!(w.factory.treasury_wasm(), BytesN::from_array(&env, &TREASURY_V5_HASH));
    assert_eq!(w.factory.registry(), w.registry);
    assert_eq!(w.factory.tokens(), vec![&env, w.token.clone(), w.other.clone()]);
    assert_eq!(w.factory.deposit_cap(&w.token), Some(DEPOSIT_CAP));
    assert_eq!(w.factory.deposit_cap(&w.other), Some(OTHER_CAP));
    assert_eq!(w.factory.deposit_cap(&Address::generate(&env)), None);
}

// ---- the deposit caps: as in v4.1 ------------------------------------------------------

#[test]
fn every_treasury_is_born_with_the_factory_deposit_cap() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let treasury = w.factory.create(&setup(&w, 0, false));
    let cap: i128 = read(&env, &treasury, "deposit_cap", vec![&env]);
    assert_eq!(cap, DEPOSIT_CAP);
}

/// Funding above the cap refuses the whole setup — no treasury half-made, nothing moved.
#[test]
fn funding_above_the_deposit_cap_aborts_the_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let s = setup(&w, DEPOSIT_CAP + 1, true);
    assert!(w.factory.try_create(&s).is_err());
    assert_eq!(w.token_client.balance(&w.owner), OWNER_START);
    assert_eq!(owned_by(&env, &w.registry, &w.owner).len(), 0);

    let at_cap = w.factory.create(&setup(&w, DEPOSIT_CAP, false));
    assert_eq!(w.token_client.balance(&at_cap), DEPOSIT_CAP);
}

/// The cap follows the token: a fund that is over `token`'s cap is within `other`'s.
#[test]
fn each_token_carries_its_own_cap() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, OTHER_CAP, false);
    s.token = w.other.clone();

    let treasury = w.factory.create(&s);

    let cap: i128 = read(&env, &treasury, "deposit_cap", vec![&env]);
    assert_eq!(cap, OTHER_CAP);
    assert_eq!(TokenClient::new(&env, &w.other).balance(&treasury), OTHER_CAP);

    let mut over = setup(&w, OTHER_CAP, false);
    over.salt = BytesN::from_array(&env, &[9u8; 32]);
    assert!(w.factory.try_create(&over).is_err(), "OTHER_CAP is over the first token's cap");
}

/// A token without a cap is not "uncapped": the factory refuses to make the treasury.
#[test]
fn a_token_the_factory_was_not_given_is_refused() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.token = minted_token(&env, &w.owner);
    assert!(w.factory.try_create(&s).is_err());
}

#[test]
#[should_panic(expected = "at least one token")]
fn a_factory_needs_at_least_one_token() {
    let env = Env::default();
    let registry = env.register(REGISTRY_WASM, ());
    let none: soroban_sdk::Vec<TokenCap> = soroban_sdk::Vec::new(&env);
    env.register(TreasuryFactory, (treasury_wasm(&env), registry, none));
}

#[test]
#[should_panic(expected = "token listed twice")]
fn a_token_cannot_be_given_two_caps() {
    let env = Env::default();
    let registry = env.register(REGISTRY_WASM, ());
    let token = Address::generate(&env);
    let caps = vec![
        &env,
        TokenCap { token: token.clone(), cap: 1 },
        TokenCap { token, cap: 2 },
    ];
    env.register(TreasuryFactory, (treasury_wasm(&env), registry, caps));
}

#[test]
#[should_panic(expected = "deposit cap must not be negative")]
fn a_negative_cap_is_refused_at_deploy() {
    let env = Env::default();
    let registry = env.register(REGISTRY_WASM, ());
    let caps = vec![&env, TokenCap { token: Address::generate(&env), cap: -1 }];
    env.register(TreasuryFactory, (treasury_wasm(&env), registry, caps));
}

#[test]
fn create_sets_the_monthly_budget_and_payee_caps() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    let float = Address::generate(&env);
    s.monthly_limit = 2_000_000_000;
    s.payees.push_back(float.clone());
    s.payee_caps.push_back(PayeeCap { payee: float.clone(), cap: 50_000_000 });

    let treasury = w.factory.create(&s);
    // still one owner signature
    let roots = env.auths().into_iter().filter(|(who, _)| *who == w.owner).count();
    assert_eq!(roots, 1);

    let monthly: i128 = read(&env, &treasury, "monthly_limit", vec![&env]);
    assert_eq!(monthly, 2_000_000_000);
    let cap: i128 = read(&env, &treasury, "payee_cap", vec![&env, float.into_val(&env)]);
    assert_eq!(cap, 50_000_000);
}

#[test]
#[should_panic]
fn a_negative_monthly_limit_fails_the_whole_creation() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.monthly_limit = -1;
    w.factory.create(&s);
}

// ---- found while the review package was written (sixth review, S15) -----------------------

/// A negative `fund` is nonsense, and nonsense is refused, not skipped.
#[test]
#[should_panic(expected = "fund must not be negative")]
fn a_negative_fund_is_refused() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    w.factory.create(&setup(&w, -1, false));
}

/// A threshold given with both questions switched off still reaches the treasury, which
/// judges it: a negative one aborts the creation instead of being dropped unseen.
#[test]
#[should_panic]
fn a_negative_threshold_is_judged_even_with_the_questions_off() {
    let env = Env::default();
    env.mock_all_auths();
    let w = world(&env);
    let mut s = setup(&w, 0, false);
    s.ask_above = -1;
    w.factory.create(&s);
}

/// The factory is kept alive by being used: a creation extends the factory's own entry to
/// the longest the network grants. On mainnet's lifetimes, not the test ledger's.
#[test]
fn a_creation_keeps_the_factory_alive() {
    use soroban_sdk::testutils::storage::Instance as _;
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 2_073_600;
        li.max_entry_ttl = 3_110_400;
    });
    let w = world(&env);
    let max = env.storage().max_ttl();
    let ttl = || env.as_contract(&w.factory.address, || env.storage().instance().get_ttl());
    env.ledger().with_mut(|li| li.sequence_number += 500_000);
    assert!(ttl() < max - 400_000);
    w.factory.create(&setup(&w, 0, false));
    assert_eq!(ttl(), max);
}
