#![no_std]
//! Eunomia Treasury Factory — v5
//!
//! One signature from zero to a treasury with its agents. `create` deploys a v5 treasury
//! and sets it up in a single invocation: the owner authorises the root call once, and every
//! sub-call the treasury, the token and the registry require from the owner hangs off that
//! one authorisation tree.
//!
//! The factory holds no funds and has no admin. It only knows which treasury code to
//! instantiate (the wasm hash the app ships), where the registry is and which tokens a
//! treasury may hold, each with the deposit cap it is born with — all fixed at deploy time,
//! so a factory can never be re-pointed at different code or loosened after users trusted it.
//!
//! It stands beside the v4.1 factory (`contracts/treasury_factory`), which keeps making v4
//! treasuries; nothing here touches a treasury that already exists. What is new:
//!
//! * the setup carries what a v5 treasury adds — a budget per agent, when the owner wants
//!   to be asked, and a second approver;
//! * **the treasury's address is bound to its owner** (fourth review, L4). v4.1 derived it
//!   from the salt alone, so whoever saw a salt first could take that address and make the
//!   owner's own `create` fail. The deploy salt is now `sha256(owner ‖ salt)`: a salt
//!   somebody else uses lands somewhere else.
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, xdr::ToXdr, Address,
    Bytes, BytesN, Env, Vec,
};

/// A time-bound, spend-capped credential for one agent key, optionally narrowed to payees.
#[contracttype]
#[derive(Clone)]
pub struct AgentBudget {
    pub agent: Address,
    pub valid_until: u64,
    pub limit: i128,
    /// Empty = any payee the treasury accepts.
    pub payees: Vec<Address>,
}

/// A monthly ceiling on what one payee may receive.
#[contracttype]
#[derive(Clone)]
pub struct PayeeCap {
    pub payee: Address,
    pub cap: i128,
}

/// Everything a treasury needs to be useful on the first ledger it exists in.
#[contracttype]
#[derive(Clone)]
pub struct Setup {
    /// Owner of the funds: becomes the treasury's admin, the one key that spends without a
    /// budget.
    pub owner: Address,
    /// SEP-41 / SAC token the treasury holds and spends.
    pub token: Address,
    pub daily_limit: i128,
    pub per_task_limit: i128,
    /// Most the agents may move per UTC calendar month (0 = no monthly limit).
    pub monthly_limit: i128,
    /// Payees approved from the start (may be empty).
    pub payees: Vec<Address>,
    /// Monthly caps on individual payees (may be empty). A cap does not approve its payee.
    pub payee_caps: Vec<PayeeCap>,
    /// A budget for each agent key that starts with the treasury (may be empty; the treasury
    /// bounds how many it keeps).
    pub budgets: Vec<AgentBudget>,
    /// Hold a payment above `ask_above` for the owner's approval…
    pub ask_enabled: bool,
    pub ask_above: i128,
    /// …and/or a payment to an address the owner has not approved.
    pub ask_new_payee: bool,
    /// A second approver: empty = none, one entry = that address.
    /// (A `Vec` rather than an `Option`, like every optional part of this struct.)
    pub approver: Vec<Address>,
    /// Amount of `token` deposited from the owner into the treasury (0 = unfunded). Refused
    /// as a whole if it exceeds the token's deposit cap.
    pub fund: i128,
    /// Record the treasury under the owner in the registry (cross-device recovery).
    pub register: bool,
    /// Caller-chosen; the treasury address is derived from the factory, the owner and this.
    pub salt: BytesN<32>,
}

/// A token the factory accepts and the deposit cap its treasuries are born with
/// (0 = uncapped), in the token's own units.
#[contracttype]
#[derive(Clone)]
pub struct TokenCap {
    pub token: Address,
    pub cap: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    TreasuryWasm,
    Registry,
    /// The accepted tokens, in the order the deployer gave them.
    Tokens,
    DepositCap(Address),
}

/// The slice of the treasury interface the factory drives. Every call but `deposit` is
/// admin-only on the treasury, so each one becomes a sub-invocation under the owner's
/// authorisation.
#[contractclient(name = "TreasuryClient")]
pub trait TreasuryApi {
    fn add_payee(env: Env, payee: Address);
    fn set_budget(env: Env, agent: Address, valid_until: u64, limit: i128, payees: Vec<Address>);
    fn set_monthly_limit(env: Env, limit: i128);
    fn set_payee_cap(env: Env, payee: Address, cap: i128);
    fn set_approval(env: Env, ask_enabled: bool, ask_above: i128, ask_new_payee: bool);
    fn set_approver(env: Env, approver: Address);
    fn deposit(env: Env, from: Address, amount: i128);
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryApi {
    fn register(env: Env, owner: Address, treasury: Address);
}

/// The factory's own entry is extended once it is within a week of the network's maximum.
const KEEP_TTL_SLACK: u32 = 7 * 17_280; // a week of 5-second ledgers

#[contract]
pub struct TreasuryFactory;

#[contractimpl]
impl TreasuryFactory {
    /// Pins the treasury code, the registry and the accepted tokens with their deposit caps.
    /// Immutable after deploy (no setters): a factory that could be re-pointed would be a way
    /// to hand users different code, and one whose caps could be raised would make the beta
    /// bound a promise only.
    pub fn __constructor(env: Env, treasury_wasm: BytesN<32>, registry: Address, caps: Vec<TokenCap>) {
        if caps.is_empty() {
            panic!("at least one token");
        }
        let mut tokens: Vec<Address> = Vec::new(&env);
        for c in caps.iter() {
            if c.cap < 0 {
                panic!("deposit cap must not be negative");
            }
            if tokens.contains(&c.token) {
                panic!("token listed twice");
            }
            tokens.push_back(c.token.clone());
            env.storage()
                .instance()
                .set(&DataKey::DepositCap(c.token.clone()), &c.cap);
        }
        env.storage()
            .instance()
            .set(&DataKey::TreasuryWasm, &treasury_wasm);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage().instance().set(&DataKey::Tokens, &tokens);
    }

    /// The deposit cap a treasury of `token` is born with (0 = uncapped), or `None` for a
    /// token this factory does not accept.
    pub fn deposit_cap(env: Env, token: Address) -> Option<i128> {
        env.storage().instance().get(&DataKey::DepositCap(token))
    }

    /// The tokens a treasury from this factory may hold.
    pub fn tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&DataKey::Tokens).unwrap()
    }

    pub fn treasury_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::TreasuryWasm).unwrap()
    }

    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Registry).unwrap()
    }

    /// Where `owner`'s treasury for `salt` is, or will be: the address `create` deploys to.
    /// It depends on the owner, so nobody else's `create` can land on it.
    pub fn treasury_address(env: Env, owner: Address, salt: BytesN<32>) -> Address {
        env.deployer()
            .with_current_contract(Self::bound_salt(&env, &owner, &salt))
            .deployed_address()
    }

    /// Deploy a treasury and set it up — one owner signature for the whole thing.
    ///
    /// Any refusal (an incoherent policy in the constructor, an invalid budget, an unfunded
    /// owner, a fund above the cap) aborts the entire transaction: no half-configured
    /// treasury can exist.
    pub fn create(env: Env, s: Setup) -> Address {
        s.owner.require_auth();
        if s.approver.len() > 1 {
            panic!("at most one approver");
        }
        if s.fund < 0 {
            panic!("fund must not be negative");
        }
        // The factory is kept alive by being used: each creation extends its own entry to
        // the longest the network grants, so a quiet stretch does not leave the next owner
        // paying to restore it first (sixth review, S15). Measured down from the maximum,
        // for the reason the treasury's `keep` gives.
        let max = env.storage().max_ttl();
        env.storage()
            .instance()
            .extend_ttl(max.saturating_sub(KEEP_TTL_SLACK), max);
        let wasm: BytesN<32> = env.storage().instance().get(&DataKey::TreasuryWasm).unwrap();
        let registry: Address = env.storage().instance().get(&DataKey::Registry).unwrap();
        let deposit_cap: i128 = match Self::deposit_cap(env.clone(), s.token.clone()) {
            Some(cap) => cap,
            None => panic!("token not accepted"),
        };

        // 1. The treasury: constructor validates the policy (InvalidLimits aborts here).
        let treasury = env
            .deployer()
            .with_current_contract(Self::bound_salt(&env, &s.owner, &s.salt))
            .deploy_v2(
                wasm,
                (
                    s.owner.clone(),
                    s.token.clone(),
                    s.daily_limit,
                    s.per_task_limit,
                    deposit_cap,
                ),
            );
        let t = TreasuryClient::new(&env, &treasury);

        // 2. Approved payees, their caps, and the monthly budget.
        for payee in s.payees.iter() {
            t.add_payee(&payee);
        }
        for c in s.payee_caps.iter() {
            t.set_payee_cap(&c.payee, &c.cap);
        }
        if s.monthly_limit != 0 {
            t.set_monthly_limit(&s.monthly_limit);
        }

        // 3. The agents, each with a budget of its own.
        for b in s.budgets.iter() {
            t.set_budget(&b.agent, &b.valid_until, &b.limit, &b.payees);
        }

        // 4. When the owner wants to be asked, and who else may answer.
        //    A threshold given with both questions off is passed on as well, so the treasury
        //    judges it (a negative one aborts) instead of the factory dropping it unseen.
        if s.ask_enabled || s.ask_new_payee || s.ask_above != 0 {
            t.set_approval(&s.ask_enabled, &s.ask_above, &s.ask_new_payee);
        }
        if let Some(approver) = s.approver.first() {
            t.set_approver(&approver);
        }

        // 5. Funding, straight from the owner through the capped deposit — the treasury never
        //    touches the owner's key; the owner's signature covers the transfer inside it.
        if s.fund > 0 {
            t.deposit(&s.owner, &s.fund);
        }

        // 6. Cross-device discovery.
        if s.register {
            RegistryClient::new(&env, &registry).register(&s.owner, &treasury);
        }

        env.events()
            .publish((symbol_short!("created"), s.owner), treasury.clone());
        treasury
    }
}

impl TreasuryFactory {
    /// `sha256(owner ‖ salt)`: the owner's address in its XDR form, then the 32 salt bytes.
    fn bound_salt(env: &Env, owner: &Address, salt: &BytesN<32>) -> BytesN<32> {
        let mut bytes: Bytes = owner.clone().to_xdr(env);
        bytes.append(&Bytes::from(salt.clone()));
        env.crypto().sha256(&bytes).to_bytes()
    }
}

mod test;
