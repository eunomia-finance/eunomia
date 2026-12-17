#![no_std]
//! Eunomia Agent Treasury — v5
//!
//! A non-custodial treasury that lets an owner delegate spending to AI agents while the
//! *contract* — not the model's good behaviour — enforces hard limits. Every payment is
//! checked against a policy (approved payees, a per-payment cap, a rolling 24h limit, a
//! calendar-month budget, a monthly cap per payee) and refused on-chain if it breaks one.
//!
//! v4 is the version the mainnet beta opened with (`contracts/treasury`, kept as deployed).
//! v5 is that contract plus what its users asked for:
//!
//! * **Several agents, each with its own budget.** v4 had one Leash at a time; approving a
//!   budget replaced the one that was running. A treasury now holds a budget per agent key:
//!   its own cap, its own deadline, its own list of payees. And there is no "root agent" any
//!   more: the only key that spends without a budget is the owner's own.
//! * **Approval by amount, and for a new payee.** A limit could only let a payment through
//!   or refuse it. The owner can now choose to be asked: a payment above a threshold, or to an
//!   address not yet approved, is *held* — recorded, not paid — until the owner releases that
//!   one payment or declines it. Releasing changes no limit, and every limit is checked again
//!   at the moment of release: an approval never lets through what the policy would refuse.
//! * **A second approver.** One more address — not the owner, not an agent — may release
//!   held payments to approved payees, decline them, and pause the treasury. It cannot
//!   withdraw, release a payment to a new payee, approve a payee, change a limit or add an
//!   agent.
//! * **Three low findings from the fourth review, closed:** entries are kept alive when they
//!   are written (L1), and an escrow's lifetime can no longer ask the network for more than
//!   it grants (L2). L4 is in the factory.
//!
//! There is still no upgrade entry point and no admin above the owner.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    symbol_short, token, Address, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    // ---- 1..=17: identical to v4, so an agent reads the same code the same way ----
    InvalidAmount = 1,
    PayeeNotWhitelisted = 2,
    ExceedsTaskLimit = 3,
    ExceedsDailyLimit = 4,
    BelowReputationThreshold = 5,
    InsufficientFreeBalance = 6,
    EscrowNotFound = 7,
    DeadlineNotReached = 8,
    Paused = 9,
    /// The agent's own budget would be exceeded (v4: the Leash's cap).
    ExceedsSessionLimit = 10,
    InvalidLimits = 11,
    InvalidDeadline = 12,
    // 13 is deliberately skipped: the USDC token contract raises #13 (missing trustline)
    // from inside `pay`, and agents read both through the same `Error(Contract, #N)`.
    ExceedsPayeeCap = 14,
    ExceedsMonthlyLimit = 15,
    ExceedsDepositCap = 16,
    /// The agent's budget names its payees, and this is not one of them.
    PayeeOutsideTaskBudget = 17,
    // ---- v5 ----
    HoldNotFound = 18,
    /// Too many payments are waiting for the owner (in all, or from this agent).
    TooManyHolds = 19,
    /// The caller may not do this: not the owner, or an approver reaching past its role.
    NotAuthorized = 20,
    /// The caller has no budget on this treasury, or it has run out its time.
    NoActiveBudget = 21,
    TooManyAgents = 22,
    /// The held payment waited longer than a held payment may.
    HoldExpired = 23,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    /// Owner of the funds; the only one who can change the policy.
    pub admin: Address,
    /// Always the owner in v5; the field stays so the struct reads as v4's did. v4 let a
    /// second key spend with no budget of its own (the "root agent"); in v5 every key but the
    /// owner's spends under a budget the owner gave it and can take away.
    pub agent: Address,
    /// SEP-41 / SAC token the treasury holds and spends (e.g. USDC).
    pub token: Address,
    /// Max total spend allowed inside any rolling 24-hour window, across every agent. A
    /// payment counts for 24 to 25 hours: never less than the day, sometimes up to an hour
    /// more.
    pub daily_limit: i128,
    /// Max spend allowed in a SINGLE payment (a per-PAYMENT cap, checked per call).
    /// `TaskSpent` accumulates spend per `task_id` for attribution only — it is NOT
    /// capped against this limit, so several sub-cap payments to the same task_id are
    /// allowed; the real cumulative bound is the rolling 24h `daily_limit`.
    pub per_task_limit: i128,
}

/// One agent's credential: time-bound, spend-capped, and optionally narrowed to named payees.
/// Setting it again for the same agent replaces it and starts `spent` from zero.
#[contracttype]
#[derive(Clone)]
pub struct Budget {
    pub valid_until: u64,
    pub limit: i128,
    pub spent: i128,
    /// The payees this agent may pay. Empty = any payee the treasury accepts.
    pub payees: Vec<Address>,
}

/// When the owner wants to be asked. Off by default: a v5 treasury nobody has configured
/// behaves like a v4 one.
#[contracttype]
#[derive(Clone)]
pub struct Approval {
    /// Hold a payment above `ask_above`.
    pub ask_enabled: bool,
    /// The threshold, in the treasury's token. 0 with `ask_enabled` = ask for every payment.
    pub ask_above: i128,
    /// Hold a payment to an address the owner has not approved, instead of refusing it (#2).
    pub ask_new_payee: bool,
}

/// A payment that passed every limit and is waiting for a yes or a no. Nothing is reserved
/// for it and no limit is charged until it is released.
#[contracttype]
#[derive(Clone)]
pub struct Hold {
    pub agent: Address,
    pub to: Address,
    pub amount: i128,
    pub task_id: u64,
    pub created: u64,
    /// After this (UNIX seconds) it can only be declined.
    pub expires: u64,
    /// `to` was not an approved payee when the payment was asked for.
    pub new_payee: bool,
}

/// What the treasury keeps in its instance to list the open holds without an indexer.
#[contracttype]
#[derive(Clone)]
pub struct HoldRef {
    pub id: u64,
    pub agent: Address,
    pub expires: u64,
}

/// What `pay` did with a payment the policy allows.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Payment {
    /// Sent.
    Paid,
    /// Recorded under this id; it moves when the owner (or the approver) releases it.
    Held(u64),
}

/// An outcome-bound payment: `amount` is reserved (locked) in the treasury for
/// `payee` against `task_id`, releasable on approval or refundable after `deadline`
/// (UNIX seconds). The funds never leave until release — refund just unlocks them.
#[contracttype]
#[derive(Clone)]
pub struct Escrow {
    pub payee: Address,
    pub amount: i128,
    pub task_id: u64,
    pub deadline: u64,
    /// Who committed it — the only agent that may refund it after the deadline.
    pub agent: Address,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    Payee(Address),
    /// Spend bucketed per hour (`timestamp / 3600`) — the rolling 24h window sums
    /// the last 25 buckets. Old buckets are simply never read again; persistent
    /// min-TTL far exceeds 24h, so an in-window bucket can never be archived.
    HourSpent(u64),
    TaskSpent(u64),
    RepRegistry,
    MinReputation,
    /// Poseidon Merkle root over the payee set a compliance proof is checked against.
    WhitelistRoot,
    EscrowEntry(u64),
    NextEscrowId,
    Locked,
    Paused,
    /// Most this treasury may hold after a `deposit`. Set once in the constructor, no setter.
    DepositCap,
    /// Most the agents may move in one UTC calendar month (0 / absent = no monthly limit).
    MonthlyLimit,
    /// Agent-moved value per month, keyed by `month_of(timestamp)`.
    MonthSpent(u32),
    /// Most one payee may receive per UTC calendar month (absent = only the other limits).
    PayeeCap(Address),
    PayeeSpent(Address, u32),
    // ---- v5 ----
    /// One agent's budget.
    Budget(Address),
    /// Every agent that has a budget entry, at most `MAX_AGENTS`.
    Agents,
    Approval,
    Approver,
    Hold(u64),
    NextHoldId,
    /// The holds that have not been released or declined, at most `MAX_OPEN_HOLDS`.
    OpenHolds,
}

/// Minimal reputation-oracle interface Eunomia reads to authorize a *non-whitelisted*
/// payee by its earned trust. Targets an ERC-8004-style reputation registry
/// (e.g. stellar-8004). `reputation_of` returns an opaque, monotonic score where
/// a higher value means more trustworthy.
#[contractclient(name = "ReputationClient")]
pub trait ReputationOracle {
    fn reputation_of(env: Env, agent: Address) -> i128;
}

const SECONDS_PER_HOUR: u64 = 3_600;
const WINDOW_HOURS: u64 = 24;
const SECONDS_PER_DAY: u64 = 86_400;
/// Ledgers close about every 5 seconds. Lifetimes are granted in ledgers and deadlines are in
/// seconds, so this is the one assumption that turns one into the other: if the network
/// closes ledgers faster, an entry given "to its deadline and a week" lives fewer days than
/// that. The week is the margin; `bump` is the remedy for an escrow far out.
const SECONDS_PER_LEDGER: u64 = 5;
const LEDGERS_PER_WEEK: u32 = 120_960;
// Instance storage (Config, Locked, the agent list, the approval settings, the open holds,
// Paused…) holds the treasury's core policy. A low-activity treasury would never otherwise
// bump its instance TTL, so it could be archived and demand a restore before it works again.
// Every mutation extends the instance TTL to keep the contract callable; cheap (a near-no-op
// once already extended).
const INSTANCE_TTL_THRESHOLD: u32 = LEDGERS_PER_WEEK; // extend once < ~1 week of TTL remains…
const INSTANCE_TTL_EXTEND_TO: u32 = 4 * LEDGERS_PER_WEEK; // …back up to ~1 month
// Month buckets (total and per payee) must outlive the month they count. Each write asks
// for ~4 months. On mainnet a new entry is already born with about that much (the network's
// minimum lifetime, ~120 days), so there the request changes nothing and the guarantee is
// the network's own: a bucket lives at least ~120 days from its first write, and it is read
// for at most 31. On a network with a shorter minimum the extension is what keeps it.
const MONTH_TTL_THRESHOLD: u32 = 8 * LEDGERS_PER_WEEK;
const MONTH_TTL_EXTEND_TO: u32 = 17 * LEDGERS_PER_WEEK;
/// Entries the owner wrote once and may not touch for months — an approved payee, its cap, a
/// task's total — are extended to the longest the network grants whenever they are written or
/// used (fourth review, L1). An entry within this much of the maximum is left alone, so one
/// that is used every day is extended once a week, not on every payment.
const KEEP_TTL_SLACK: u32 = LEDGERS_PER_WEEK;

/// A budget names at most this many payees.
pub const MAX_TASK_PAYEES: u32 = 16;
/// A treasury keeps at most this many agents. Bounded so one call can list them, and so the
/// owner's "revoke everything" fits in one transaction.
pub const MAX_AGENTS: u32 = 8;
/// Payments that may wait for the owner at once. The list lives in instance storage, which
/// every call loads; and an owner asked sixteen questions is already being flooded.
pub const MAX_OPEN_HOLDS: u32 = 16;
/// …and how many of those one agent may hold, so one agent cannot take every slot.
pub const MAX_HOLDS_PER_AGENT: u32 = 4;
/// A held payment can be released for this long. After that the question is stale — prices
/// move, the task is over — and it can only be declined.
pub const HOLD_SECONDS: u64 = 7 * SECONDS_PER_DAY;
/// `bump` takes at most this many payees and this many escrows per call — each payee is two
/// entries, and a transaction may only read so many.
pub const MAX_BUMP: u32 = 16;
/// Reported by `version()` so clients can tell which policy surface a treasury speaks.
pub const VERSION: u32 = 5;

/// How many payments the compliance circuit can attest to in one period.
///
/// This is not a treasury parameter — it is the batch size the circuit is compiled with
/// (`params[0]` in `circuits/circuits.json`) and it decides what a period's spend may be
/// at most: the circuit caps every slot at `per_task_limit` and forces the batch to equal
/// the period's on-chain total exactly. A daily limit above `MAX_BATCH * per_task_limit`
/// therefore lets the agents spend a day that no proof can cover — and since the verifier
/// only asks periods to move forward, that day would drop out of the attestation record
/// silently. The policy is refused instead, so capacity and enforcement cannot disagree.
///
/// Raising it means recompiling the circuit, a new trusted setup, and a new verifier.
pub const MAX_BATCH: i128 = 16;

/// Who is spending: the owner, or an agent under its budget.
enum Spender {
    Root,
    Budgeted(Budget),
}

/// Who is answering a held payment.
#[derive(PartialEq)]
enum Role {
    Admin,
    Approver,
}

#[contract]
pub struct Treasury;

#[contractimpl]
impl Treasury {
    /// Atomic init at deploy time (no front-runnable `initialize`).
    /// Limits are validated here so a treasury can never exist with a policy
    /// that contradicts itself (e.g. per-payment above daily).
    ///
    /// `deposit_cap` (0 = none) is fixed for the treasury's life: nothing can raise it, so a
    /// factory that pins one hands out treasuries the owner cannot over-fund through `deposit`.
    ///
    /// There is one key without a budget, the owner's. v4's constructor also took a "root
    /// agent"; v5 has none to take.
    pub fn __constructor(
        env: Env,
        admin: Address,
        token: Address,
        daily_limit: i128,
        per_task_limit: i128,
        deposit_cap: i128,
    ) {
        if !Self::limits_are_coherent(daily_limit, per_task_limit) || deposit_cap < 0 {
            panic_with_error!(&env, Error::InvalidLimits);
        }
        env.storage().instance().set(&DataKey::DepositCap, &deposit_cap);
        let cfg = Config {
            agent: admin.clone(),
            admin,
            token,
            daily_limit,
            per_task_limit,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        Self::bump_instance(&env);
    }

    // ---- payees ----------------------------------------------------------------

    /// Approve a payee. Admin-only.
    pub fn add_payee(env: Env, payee: Address) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        Self::approve_payee(&env, &payee);
    }

    /// Remove a payee from the approved set. Admin-only.
    pub fn remove_payee(env: Env, payee: Address) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage()
            .persistent()
            .remove(&DataKey::Payee(payee.clone()));
        env.events().publish((symbol_short!("payee_rm"),), payee);
    }

    /// Set (or update) the reputation gate. Admin-only. With `min_reputation > 0`,
    /// a payee that is NOT on the whitelist can still be paid when its score from
    /// `registry` is >= `min_reputation` — turning the static allowlist into an
    /// earned-trust gate. Set `min_reputation = 0` to disable (whitelist-only).
    pub fn set_reputation_policy(env: Env, registry: Address, min_reputation: i128) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage()
            .instance()
            .set(&DataKey::RepRegistry, &registry);
        env.storage()
            .instance()
            .set(&DataKey::MinReputation, &min_reputation);
        env.events()
            .publish((symbol_short!("rep_gate"),), (registry, min_reputation));
    }

    /// Publish the Merkle root of the payee set that compliance proofs are checked
    /// against. Admin-only: the root IS the owner's policy statement, so an agent that
    /// could write it would be choosing the payee set its own proof is verified against.
    ///
    /// The root is not derived from `DataKey::Payee` — the whitelist is a key-per-payee
    /// map with no on-chain enumeration, and the circuit's Poseidon hash has no host
    /// implementation to rebuild it with. The owner computes it off-chain and anchors it
    /// here; the event makes every change auditable.
    pub fn set_whitelist_root(env: Env, root: BytesN<32>) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage().instance().set(&DataKey::WhitelistRoot, &root);
        env.events().publish((symbol_short!("wl_root"),), root);
    }

    /// The active reputation gate, if any: `(registry, min_reputation)`.
    pub fn get_reputation_policy(env: Env) -> Option<(Address, i128)> {
        let registry: Option<Address> = env.storage().instance().get(&DataKey::RepRegistry);
        let min = env
            .storage()
            .instance()
            .get(&DataKey::MinReputation)
            .unwrap_or(0_i128);
        registry.map(|r| (r, min))
    }

    // ---- agents: one budget each ------------------------------------------------

    /// Give `agent` a budget: it may move up to `limit` until `valid_until`, to `payees`
    /// only when the list is not empty (each must still be a payee the treasury accepts).
    /// Admin-only. Setting it again for the same agent replaces the budget and starts its
    /// spend from zero (rotation); other agents are untouched.
    ///
    /// The owner has no budget and cannot be given one, and the approver cannot be an agent:
    /// the one who answers a question must not be the one who asks it.
    pub fn set_budget(
        env: Env,
        agent: Address,
        valid_until: u64,
        limit: i128,
        payees: Vec<Address>,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        let now = env.ledger().timestamp();
        if limit <= 0
            || valid_until <= now
            || payees.len() > MAX_TASK_PAYEES
            || agent == cfg.admin
            || Self::approver(env.clone()) == Some(agent.clone())
        {
            return Err(Error::InvalidLimits);
        }

        let mut agents = Self::agents(env.clone());
        if !agents.contains(&agent) {
            // Make room first: a budget that ran out its time is not an agent any more.
            if agents.len() >= MAX_AGENTS {
                agents = Self::without_expired(&env, agents, now);
            }
            if agents.len() >= MAX_AGENTS {
                return Err(Error::TooManyAgents);
            }
            agents.push_back(agent.clone());
            env.storage().instance().set(&DataKey::Agents, &agents);
        }

        let key = DataKey::Budget(agent.clone());
        let budget = Budget {
            valid_until,
            limit,
            spent: 0,
            payees: payees.clone(),
        };
        env.storage().persistent().set(&key, &budget);
        Self::keep_until(&env, &key, valid_until - now);
        // `session` is the event v4 published for a Leash: counters built on it keep counting.
        env.events().publish(
            (symbol_short!("session"),),
            (agent.clone(), valid_until, limit),
        );
        env.events()
            .publish((symbol_short!("budget"), agent), (valid_until, limit, payees));
        Ok(())
    }

    /// Take `agent`'s budget away, now, together with every payment of its that is waiting
    /// for approval. Admin-only; deliberately works while paused (incident response).
    pub fn revoke_budget(env: Env, agent: Address) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage()
            .persistent()
            .remove(&DataKey::Budget(agent.clone()));
        let mut agents = Self::agents(env.clone());
        if let Some(i) = agents.first_index_of(&agent) {
            agents.remove(i);
            env.storage().instance().set(&DataKey::Agents, &agents);
        }
        Self::drop_holds(&env, Some(&agent));
        env.events().publish((symbol_short!("revoked"),), agent);
    }

    /// Take every agent's budget away and drop every held payment — one signature that
    /// leaves only the owner able to move anything. Admin-only; works while paused.
    pub fn revoke_all(env: Env) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        for agent in Self::agents(env.clone()).iter() {
            env.storage().persistent().remove(&DataKey::Budget(agent));
        }
        env.storage()
            .instance()
            .set(&DataKey::Agents, &Vec::<Address>::new(&env));
        Self::drop_holds(&env, None);
        env.events().publish((symbol_short!("revoked"),), ());
    }

    /// Every agent with a budget entry, including ones whose time has run out (callers
    /// compare `valid_until` to now; the contract itself ignores an expired budget).
    pub fn agents(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Agents)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// `agent`'s stored budget, if any — including an expired one.
    pub fn budget(env: Env, agent: Address) -> Option<Budget> {
        env.storage().persistent().get(&DataKey::Budget(agent))
    }

    // ---- approval: when the owner wants to be asked ---------------------------------

    /// Choose when a payment waits for a yes: above an amount (`ask_enabled` + `ask_above`,
    /// where 0 asks for every payment), and/or when it goes to an address not yet approved
    /// (`ask_new_payee`; without it such a payment is refused, as in v4). Admin-only.
    ///
    /// The threshold sits *inside* the limits: a payment a limit refuses is still refused,
    /// never held. And it is a threshold on one payment, not on a sum: an agent can make
    /// several payments just under it, and what bounds those is what always did — its
    /// budget, the daily limit, the monthly limit and the payee caps.
    pub fn set_approval(
        env: Env,
        ask_enabled: bool,
        ask_above: i128,
        ask_new_payee: bool,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if ask_above < 0 {
            return Err(Error::InvalidLimits);
        }
        let approval = Approval {
            ask_enabled,
            ask_above,
            ask_new_payee,
        };
        env.storage().instance().set(&DataKey::Approval, &approval);
        env.events().publish(
            (symbol_short!("approval"),),
            (ask_enabled, ask_above, ask_new_payee),
        );
        Ok(())
    }

    pub fn approval(env: Env) -> Approval {
        env.storage()
            .instance()
            .get(&DataKey::Approval)
            .unwrap_or(Approval {
                ask_enabled: false,
                ask_above: 0,
                ask_new_payee: false,
            })
    }

    /// Name a second address that may release held payments to approved payees, decline
    /// them, and pause. Admin-only. It can do nothing else: not withdraw, not approve a new
    /// payee, not change a limit, not add or remove an agent, not resume after a pause.
    ///
    /// It has to be somebody else: not the owner (who can already do all of it), and not an
    /// agent — an approver that also spends would be answering its fellow agents' questions
    /// with a key that sits on an agent's machine.
    pub fn set_approver(env: Env, approver: Address) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if approver == cfg.admin || Self::agents(env.clone()).contains(&approver) {
            return Err(Error::InvalidLimits);
        }
        env.storage().instance().set(&DataKey::Approver, &approver);
        env.events().publish((symbol_short!("approver"),), approver);
        Ok(())
    }

    /// Remove the second approver. Admin-only; works while paused.
    pub fn clear_approver(env: Env) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage().instance().remove(&DataKey::Approver);
        env.events().publish((symbol_short!("approver"),), ());
    }

    pub fn approver(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::Approver)
    }

    /// Release a held payment: `by` is the owner or the approver. Every limit is checked
    /// again now and the payment is charged now, to the budget of the agent that asked — so
    /// a release can fail on a limit exactly as the payment would, and the agent must still
    /// hold a live budget.
    ///
    /// A payment that was held because its payee was new can be released by the owner only —
    /// whatever has happened to that address since: the question was the owner's.
    /// `add_payee` (owner only) approves the address as well, so the next payment to it is
    /// not a new payee's; without it this one payment goes and the address stays unapproved.
    ///
    /// Nobody releases their own request.
    pub fn approve_hold(env: Env, by: Address, id: u64, add_payee: bool) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        by.require_auth();
        let role = Self::role_of(&env, &cfg, &by)?;
        Self::require_not_paused(&env)?;
        Self::bump_instance(&env);

        let hold: Hold = env
            .storage()
            .persistent()
            .get(&DataKey::Hold(id))
            .ok_or(Error::HoldNotFound)?;
        if env.ledger().timestamp() >= hold.expires {
            return Err(Error::HoldExpired);
        }
        if role != Role::Admin && (add_payee || hold.new_payee || by == hold.agent) {
            return Err(Error::NotAuthorized);
        }
        // The payee set is the owner's alone: the approver releases only to an address on the
        // owner's own list. An address the reputation gate would admit is not on that list —
        // the gate answers for an agent's payment, not for the approver's signature — and a
        // payee the owner has removed since the payment was asked for is not approved any
        // more. Nothing here asks the reputation registry, so a registry that stops answering
        // cannot stand between the owner and a release (sixth review, S13).
        if role != Role::Admin && !Self::is_payee(env.clone(), hold.to.clone()) {
            return Err(Error::NotAuthorized);
        }

        let spender = Self::spender_of(&env, &cfg, &hold.agent)?;
        let month = Self::check_limits(&env, &cfg, &spender, &hold.to, hold.amount)?;

        // EFFECTS: the hold is gone before anything moves.
        Self::close_hold(&env, id);
        if add_payee && !Self::is_payee(env.clone(), hold.to.clone()) {
            Self::approve_payee(&env, &hold.to);
        }
        env.events()
            .publish((symbol_short!("approved"), id), (by, add_payee));
        Self::settle(
            &env,
            &cfg,
            &hold.agent,
            spender,
            hold.task_id,
            &hold.to,
            hold.amount,
            month,
        );
        Ok(())
    }

    /// Say no to a held payment: nothing is paid and nothing was charged. `by` is the owner,
    /// the approver, or the agent that asked (withdrawing its own request). Works while
    /// paused, and on an expired hold.
    pub fn decline_hold(env: Env, by: Address, id: u64) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        by.require_auth();
        Self::bump_instance(&env);
        let hold: Hold = env
            .storage()
            .persistent()
            .get(&DataKey::Hold(id))
            .ok_or(Error::HoldNotFound)?;
        if by != hold.agent {
            Self::role_of(&env, &cfg, &by)?;
        }
        Self::close_hold(&env, id);
        env.events().publish((symbol_short!("declined"), id), by);
        Ok(())
    }

    /// The payments waiting for an answer (ids, who asked, until when). May still list a
    /// hold whose time has passed: it leaves the list when the next payment is held, when it
    /// is declined, or when its agent's budget is revoked. Compare `expires` with the ledger
    /// time before offering one for release.
    pub fn holds(env: Env) -> Vec<HoldRef> {
        env.storage()
            .instance()
            .get(&DataKey::OpenHolds)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_hold(env: Env, id: u64) -> Option<Hold> {
        env.storage().persistent().get(&DataKey::Hold(id))
    }

    // ---- v4 limits: calendar month, per payee, deposit cap ---------------------

    /// Most the agents may move per UTC calendar month, across every payee. Admin-only;
    /// 0 removes the monthly limit. Like the daily limit, lowering it below what the month
    /// already holds simply stops spending until the month turns.
    pub fn set_monthly_limit(env: Env, limit: i128) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if limit < 0 {
            return Err(Error::InvalidLimits);
        }
        env.storage().instance().set(&DataKey::MonthlyLimit, &limit);
        env.events().publish((symbol_short!("monthly"),), limit);
        Ok(())
    }

    pub fn monthly_limit(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::MonthlyLimit).unwrap_or(0)
    }

    /// Most `payee` may receive per UTC calendar month. Admin-only; 0 removes the cap. The cap
    /// does not approve the payee — it narrows what an approved (or reputation-gated) payee
    /// can be paid. Capping the agent's own float address is what bounds money that has left
    /// the treasury's protection.
    pub fn set_payee_cap(env: Env, payee: Address, cap: i128) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if cap < 0 {
            return Err(Error::InvalidLimits);
        }
        let key = DataKey::PayeeCap(payee.clone());
        if cap == 0 {
            env.storage().persistent().remove(&key);
        } else {
            env.storage().persistent().set(&key, &cap);
            Self::keep(&env, &key);
        }
        env.events().publish((symbol_short!("payee_cap"), payee), cap);
        Ok(())
    }

    /// The monthly cap on `payee`, or 0 when it has none.
    pub fn payee_cap(env: Env, payee: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::PayeeCap(payee))
            .unwrap_or(0)
    }

    /// What `payee` has been paid (or had committed in escrow) in `month`.
    pub fn payee_spent(env: Env, payee: Address, month: u32) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::PayeeSpent(payee, month))
            .unwrap_or(0)
    }

    /// Agent-moved value in `month` (see `this_month`), escrow commitments included.
    pub fn month_spent(env: Env, month: u32) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::MonthSpent(month))
            .unwrap_or(0)
    }

    /// The current UTC calendar month as `year * 12 + (month - 1)` — the key every monthly
    /// figure is stored under, so clients never re-derive the calendar themselves.
    pub fn this_month(env: Env) -> u32 {
        month_of(env.ledger().timestamp())
    }

    /// Fund the treasury from `from`, refusing anything that would take its balance above the
    /// deposit cap. The cap is the beta's exposure bound while the code is unaudited.
    ///
    /// A plain token transfer to the treasury's address does not pass through here — no
    /// contract can refuse incoming SAC transfers — so the cap binds the app, the factory and
    /// every client that funds through `deposit`, not a sender determined to go around it.
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        Self::bump_instance(&env);
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let cap = Self::deposit_cap(env.clone());
        if cap > 0 && Self::balance(env.clone()) + amount > cap {
            return Err(Error::ExceedsDepositCap);
        }
        let cfg = Self::cfg(&env);
        token::TokenClient::new(&env, &cfg.token).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );
        env.events().publish((symbol_short!("deposit"), from), amount);
        Ok(())
    }

    /// Most this treasury takes in through `deposit` (0 = uncapped). Fixed at deploy.
    pub fn deposit_cap(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::DepositCap).unwrap_or(0)
    }

    pub fn version(_env: Env) -> u32 {
        VERSION
    }

    // ---- lifecycle -----------------------------------------------------------

    /// Freeze/unfreeze spending (pay, approve_hold, create_escrow, release_escrow).
    /// Admin-only. Exit paths — refund_escrow, admin_withdraw, declining a hold, revoking a
    /// budget, and every admin setter — keep working while paused, so an incident can always
    /// be unwound.
    pub fn set_paused(env: Env, paused: bool) {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        env.storage().instance().set(&DataKey::Paused, &paused);
        env.events().publish((symbol_short!("paused"),), paused);
    }

    /// Freeze spending — the owner or the approver. Stopping is the safe direction, so the
    /// second person on a team may do it; starting again is the owner's (`set_paused`).
    pub fn pause_by(env: Env, by: Address) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        by.require_auth();
        Self::role_of(&env, &cfg, &by)?;
        Self::bump_instance(&env);
        env.storage().instance().set(&DataKey::Paused, &true);
        env.events().publish((symbol_short!("paused"),), true);
        Ok(())
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&DataKey::Paused).unwrap_or(false)
    }

    /// Owner reclaims free (unlocked) funds with their own signature. Deliberately
    /// exempt from pause, the payee gate, and the rolling window: those bound
    /// *delegated* agent spending, and the exit path must work exactly when limits
    /// are exhausted or spending is frozen. Escrow-locked funds stay locked (the
    /// commitment to payees survives; refund is the escape hatch for those).
    pub fn admin_withdraw(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let locked = Self::locked(env.clone());
        if Self::balance(env.clone()) - locked < amount {
            return Err(Error::InsufficientFreeBalance);
        }
        token::TokenClient::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        env.events()
            .publish((symbol_short!("withdrawn"),), (to, amount));
        Ok(())
    }

    /// Update the spending limits, effective immediately. Admin-only. If the new
    /// daily limit is below what the window already holds, spending resumes once
    /// the window drains — that is the intended behaviour.
    pub fn set_limits(env: Env, daily_limit: i128, per_task_limit: i128) -> Result<(), Error> {
        let mut cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        if !Self::limits_are_coherent(daily_limit, per_task_limit) {
            return Err(Error::InvalidLimits);
        }
        cfg.daily_limit = daily_limit;
        cfg.per_task_limit = per_task_limit;
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.events()
            .publish((symbol_short!("limits"),), (daily_limit, per_task_limit));
        Ok(())
    }

    /// Keep the treasury and what the owner wrote into it alive. Anyone may call it (and
    /// pays for it): it extends the contract's own entry and code, and each listed approved
    /// payee, payee cap and open escrow to the longest lifetime the network grants. It
    /// changes nothing else — it cannot create an entry that is not there.
    pub fn bump(env: Env, payees: Vec<Address>, escrows: Vec<u64>) -> Result<(), Error> {
        if payees.len() > MAX_BUMP || escrows.len() > MAX_BUMP {
            return Err(Error::InvalidLimits);
        }
        let store = env.storage().persistent();
        let max = env.storage().max_ttl();
        // All the way, not the month an ordinary call tops it up to: this is the call for a
        // treasury that may not see another one for a long time.
        env.storage().instance().extend_ttl(max, max);
        for payee in payees.iter() {
            for key in [DataKey::Payee(payee.clone()), DataKey::PayeeCap(payee)] {
                if store.has(&key) {
                    store.extend_ttl(&key, max, max);
                }
            }
        }
        for id in escrows.iter() {
            let key = DataKey::EscrowEntry(id);
            if store.has(&key) {
                store.extend_ttl(&key, max, max);
            }
        }
        Ok(())
    }

    // ---- spending ------------------------------------------------------------

    /// `agent` asks the treasury to pay `amount` to `to` for `task_id`.
    ///
    /// The contract enforces the policy and refuses any violation on-chain — in this order:
    /// paused (#9), amount (#1), a live budget for this agent (#21), an accepted payee
    /// (#2 / #5), the per-payment cap (#3), the agent's budget (#10) and its payee list
    /// (#17), the rolling 24h limit (#4), the payee's monthly cap (#14), the monthly limit
    /// (#15), the free balance (#6).
    ///
    /// A payment that passes all of that is sent — unless the owner asked to be asked
    /// (`set_approval`): above the threshold, or to an address not yet approved, it is held
    /// instead and `Payment::Held(id)` comes back. A held payment reserves nothing and is
    /// charged to no limit; everything is checked again when it is released.
    ///
    /// The owner pays through here too, as `agent`, inside the same limits and with no
    /// budget — and is never asked to approve their own payment: nothing of the owner's is
    /// held, and a payee the owner has not approved is refused, since approving it (or
    /// withdrawing) is the owner's to do directly.
    pub fn pay(
        env: Env,
        agent: Address,
        task_id: u64,
        to: Address,
        amount: i128,
    ) -> Result<Payment, Error> {
        let cfg = Self::cfg(&env);
        agent.require_auth();
        Self::require_not_paused(&env)?;
        Self::bump_instance(&env);

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let spender = Self::spender_of(&env, &cfg, &agent)?;
        let approval = Self::approval(env.clone());
        let is_owner = matches!(spender, Spender::Root);

        // ---- POLICY GATE ----------------------------------------------------
        // The payee must be approved OR (opt-in) earn a high-enough reputation score. A
        // payee that is neither (#2, or #5 under the reputation gate) is refused — unless the
        // owner chose to be asked about new payees, in which case the payment is held for
        // the owner, and only the owner can release it.
        let new_payee = match Self::payee_allowed(&env, &to) {
            Ok(()) => false,
            Err(_) if approval.ask_new_payee && !is_owner => true,
            Err(e) => return Err(e),
        };
        let month = Self::check_limits(&env, &cfg, &spender, &to, amount)?;
        // ---------------------------------------------------------------------

        let over_threshold = approval.ask_enabled && amount > approval.ask_above;
        if new_payee || (over_threshold && !is_owner) {
            let id = Self::open_hold(&env, &agent, &to, amount, task_id, new_payee)?;
            return Ok(Payment::Held(id));
        }

        Self::settle(&env, &cfg, &agent, spender, task_id, &to, amount, month);
        Ok(Payment::Paid)
    }

    // ---- views -------------------------------------------------------------

    pub fn get_config(env: Env) -> Config {
        Self::cfg(&env)
    }

    pub fn is_payee(env: Env, payee: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Payee(payee))
            .unwrap_or(false)
    }

    /// Cumulative spend recorded against `task_id` — an attribution ledger, not a cap.
    /// (The per-call limit is `Config.per_task_limit`; the cumulative bound is the daily window.)
    pub fn task_spent(env: Env, task_id: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::TaskSpent(task_id))
            .unwrap_or(0)
    }

    /// Total agent-moved value inside the closed UTC day `period_id`
    /// (`period_id = timestamp / 86400`) — the figure a compliance proof commits to.
    ///
    /// Deliberately NOT `day_spent`: the rolling window answers "how much allowance is
    /// left right now" and changes every hour, so a proof could never bind to it. This
    /// sums the 24 fixed buckets of one calendar day, giving a value that is final once
    /// the day closes. (The buckets are not extended: about four months on, reading a day
    /// needs its entries restored first — the value does not change, the read costs more.)
    ///
    /// "Moved" includes escrow commitments, not just settled payments — `create_escrow`
    /// charges the same buckets, because locking the balance is the agent exercising its
    /// budget whether or not the funds ever leave. A held payment is in it only once it is
    /// released, on the day of the release.
    pub fn period_spent(env: Env, period_id: u64) -> i128 {
        let first_hour = period_id * (SECONDS_PER_DAY / SECONDS_PER_HOUR);
        let mut total = 0_i128;
        let mut h = first_hour;
        while h < first_hour + (SECONDS_PER_DAY / SECONDS_PER_HOUR) {
            let bucket: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::HourSpent(h))
                .unwrap_or(0);
            total += bucket;
            h += 1;
        }
        total
    }

    /// The payee-set Merkle root this treasury publishes, or `None` if the owner never
    /// declared one (in which case no compliance proof can be checked against it).
    pub fn whitelist_root(env: Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::WhitelistRoot)
    }

    /// Spend inside the rolling 24-hour window (the "daily" allowance).
    pub fn day_spent(env: Env) -> i128 {
        Self::rolling_spent(&env)
    }

    pub fn balance(env: Env) -> i128 {
        let cfg = Self::cfg(&env);
        token::TokenClient::new(&env, &cfg.token).balance(&env.current_contract_address())
    }

    // ---- escrow: outcome-bound payments ------------------------------------

    /// `agent` reserves `amount` for `payee` against a future-delivered task. The funds
    /// stay in the treasury (locked, not transferred) until the owner releases them or they
    /// are refunded after `deadline`. Subject to the same payee gate and limits as a direct
    /// payment, all charged here, at commitment time (see the reasoning inline below).
    ///
    /// Nothing leaves the treasury without the owner's own `release_escrow`, so an escrow is
    /// never held for approval — and its payee must already be one the treasury accepts.
    ///
    /// The deadline can be at most as far out as the network keeps an entry alive, less a
    /// week: an escrow must never be archived while the lock still counts it.
    pub fn create_escrow(
        env: Env,
        agent: Address,
        task_id: u64,
        payee: Address,
        amount: i128,
        deadline: u64,
    ) -> Result<u64, Error> {
        let cfg = Self::cfg(&env);
        agent.require_auth();
        Self::require_not_paused(&env)?;
        Self::bump_instance(&env);

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if deadline <= now {
            return Err(Error::InvalidDeadline);
        }
        // Alive to its deadline and a week past it. v4 asked the network for that lifetime
        // whatever it was, and trapped when it was more than the network grants (fourth
        // review, L2); the same deadline is now refused by name.
        let ttl = (deadline - now) / SECONDS_PER_LEDGER + LEDGERS_PER_WEEK as u64;
        if ttl > env.storage().max_ttl() as u64 {
            return Err(Error::InvalidDeadline);
        }
        let mut spender = Self::spender_of(&env, &cfg, &agent)?;
        Self::payee_allowed(&env, &payee)?;
        // The rolling window, the monthly limits and the agent's budget all charge here.
        // Enforcing them only at release bounded what an agent could SETTLE while leaving
        // what it could COMMIT unbounded: an agent on a 100/day limit could lock an entire
        // balance in open escrows with day_spent() reading 0, and admin_withdraw only
        // reaches the free balance — so the owner lost access to their own funds without a
        // single unit being spent. The limits are the ceiling on agent-moved value,
        // committed or settled.
        let month = Self::check_limits(&env, &cfg, &spender, &payee, amount)?;

        let locked = Self::locked(env.clone());
        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextEscrowId)
            .unwrap_or(0);
        let escrow = Escrow {
            payee: payee.clone(),
            amount,
            task_id,
            deadline,
            agent: agent.clone(),
        };
        let key = DataKey::EscrowEntry(id);
        env.storage().persistent().set(&key, &escrow);
        let ttl = (ttl as u32).min(env.storage().max_ttl());
        env.storage().persistent().extend_ttl(&key, ttl, ttl);
        env.storage().instance().set(&DataKey::NextEscrowId, &(id + 1));
        env.storage().instance().set(&DataKey::Locked, &(locked + amount));
        Self::record_window_spend(&env, amount);
        Self::record_month_spend(&env, &payee, amount, month);
        if let Spender::Budgeted(ref mut b) = spender {
            b.spent += amount;
            Self::store_budget(&env, &agent, b);
        }

        env.events()
            .publish((symbol_short!("escrowed"), id), (payee, amount));
        Ok(id)
    }

    /// Admin (the owner / hirer) approves delivery → release the locked funds to the
    /// payee. The rolling window was already charged when the escrow was created, so
    /// release does not check or charge it again; the spend is accounted per task
    /// exactly like a direct `pay`.
    pub fn release_escrow(env: Env, id: u64) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::require_not_paused(&env)?;
        Self::bump_instance(&env);
        let escrow: Escrow = env
            .storage()
            .persistent()
            .get(&DataKey::EscrowEntry(id))
            .ok_or(Error::EscrowNotFound)?;

        // EFFECTS before INTERACTION (checks-effects-interactions): record the
        // attribution, drop the escrow, release the lock, then move funds out last.
        Self::record_task_spend(&env, escrow.task_id, escrow.amount);
        env.storage().persistent().remove(&DataKey::EscrowEntry(id));
        env.storage()
            .instance()
            .set(&DataKey::Locked, &(Self::locked(env.clone()) - escrow.amount));

        token::TokenClient::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &escrow.payee,
            &escrow.amount,
        );
        env.events()
            .publish((symbol_short!("released"), id), (escrow.payee, escrow.amount));
        Ok(())
    }

    /// After the deadline, the agent that committed an escrow reclaims it — the lock is
    /// released back to the treasury's free balance. No transfer, no spend recorded,
    /// and the agent's budget is NOT restored (conservative: the cap bounds what an agent
    /// may commit). Deliberately works while paused (exit path).
    pub fn refund_escrow(env: Env, id: u64) -> Result<(), Error> {
        Self::bump_instance(&env);
        let escrow: Escrow = env
            .storage()
            .persistent()
            .get(&DataKey::EscrowEntry(id))
            .ok_or(Error::EscrowNotFound)?;
        escrow.agent.require_auth();

        if env.ledger().timestamp() < escrow.deadline {
            return Err(Error::DeadlineNotReached);
        }
        env.storage().persistent().remove(&DataKey::EscrowEntry(id));
        env.storage()
            .instance()
            .set(&DataKey::Locked, &(Self::locked(env.clone()) - escrow.amount));

        env.events()
            .publish((symbol_short!("refunded"), id), (escrow.payee, escrow.amount));
        Ok(())
    }

    /// Admin unilaterally cancels an open escrow — the lock returns to the free
    /// balance, nothing is paid, no deadline needed. This is the incident-response
    /// path: a compromised agent could otherwise tie up the treasury in escrows it
    /// alone can refund. Deliberately works while paused (exit path); the agent's budget is
    /// NOT restored (consistent with refund).
    pub fn admin_cancel_escrow(env: Env, id: u64) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        cfg.admin.require_auth();
        Self::bump_instance(&env);
        let escrow: Escrow = env
            .storage()
            .persistent()
            .get(&DataKey::EscrowEntry(id))
            .ok_or(Error::EscrowNotFound)?;

        env.storage().persistent().remove(&DataKey::EscrowEntry(id));
        env.storage()
            .instance()
            .set(&DataKey::Locked, &(Self::locked(env.clone()) - escrow.amount));

        env.events()
            .publish((symbol_short!("cancelled"), id), (escrow.payee, escrow.amount));
        Ok(())
    }

    pub fn get_escrow(env: Env, id: u64) -> Option<Escrow> {
        env.storage().persistent().get(&DataKey::EscrowEntry(id))
    }

    /// Total funds currently reserved by open escrows (treasury balance minus this
    /// is the spendable free balance).
    pub fn locked(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Locked).unwrap_or(0)
    }
}

// Non-exported helpers (separate impl block so they are not part of the ABI).
impl Treasury {
    fn cfg(env: &Env) -> Config {
        env.storage().instance().get(&DataKey::Config).unwrap()
    }

    /// Extend the instance storage TTL so the treasury's core policy can't be archived out
    /// from under a low-activity treasury. Called by every mutation.
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    /// Keep a long-lived persistent entry alive: extend it to the longest the network grants
    /// unless it already has all of that but `KEEP_TTL_SLACK` (fourth review, L1).
    ///
    /// The threshold is measured down from the maximum on purpose. A new entry is born with
    /// the network's minimum lifetime (about 120 days on mainnet, against a maximum of about
    /// 180), so a rule of the form "extend when little is left" does nothing on the write
    /// that creates it — which is the write that matters for an entry nobody touches again.
    fn keep(env: &Env, key: &DataKey) {
        let max = env.storage().max_ttl();
        env.storage()
            .persistent()
            .extend_ttl(key, max.saturating_sub(KEEP_TTL_SLACK), max);
    }

    /// Keep an entry alive for `seconds` and a week past it — or as long as the network
    /// grants, when that is less. Never asks for more than `max_ttl` (fourth review, L2).
    fn keep_until(env: &Env, key: &DataKey, seconds: u64) {
        let max = env.storage().max_ttl();
        let want = seconds / SECONDS_PER_LEDGER + LEDGERS_PER_WEEK as u64;
        let ttl = if want > max as u64 { max } else { want as u32 };
        env.storage().persistent().extend_ttl(key, ttl, ttl);
    }

    fn approve_payee(env: &Env, payee: &Address) {
        let key = DataKey::Payee(payee.clone());
        env.storage().persistent().set(&key, &true);
        Self::keep(env, &key);
        env.events()
            .publish((symbol_short!("payee_add"),), payee.clone());
    }

    /// Who `agent` is to this treasury right now: the owner, an agent inside a live budget,
    /// or nobody.
    fn spender_of(env: &Env, cfg: &Config, agent: &Address) -> Result<Spender, Error> {
        if *agent == cfg.admin {
            return Ok(Spender::Root);
        }
        match Self::budget(env.clone(), agent.clone()) {
            Some(b) if env.ledger().timestamp() < b.valid_until => Ok(Spender::Budgeted(b)),
            _ => Err(Error::NoActiveBudget),
        }
    }

    /// The owner or the approver; anyone else is refused.
    fn role_of(env: &Env, cfg: &Config, by: &Address) -> Result<Role, Error> {
        if *by == cfg.admin {
            return Ok(Role::Admin);
        }
        match Self::approver(env.clone()) {
            Some(a) if a == *by => Ok(Role::Approver),
            _ => Err(Error::NotAuthorized),
        }
    }

    fn require_not_paused(env: &Env) -> Result<(), Error> {
        if Self::is_paused(env.clone()) {
            Err(Error::Paused)
        } else {
            Ok(())
        }
    }

    /// Every limit a payment of `amount` to `to` by `spender` has to fit, in the order the
    /// codes are documented. Returns the month the spend belongs to so the caller records it
    /// under the same key it was checked against. Reads only: nothing is charged here.
    fn check_limits(
        env: &Env,
        cfg: &Config,
        spender: &Spender,
        to: &Address,
        amount: i128,
    ) -> Result<u32, Error> {
        if amount > cfg.per_task_limit {
            return Err(Error::ExceedsTaskLimit);
        }
        if let Spender::Budgeted(b) = spender {
            if b.spent + amount > b.limit {
                return Err(Error::ExceedsSessionLimit);
            }
            if !b.payees.is_empty() && !b.payees.contains(to) {
                return Err(Error::PayeeOutsideTaskBudget);
            }
        }
        if Self::rolling_spent(env) + amount > cfg.daily_limit {
            return Err(Error::ExceedsDailyLimit);
        }
        let month = Self::check_month_limits(env, to, amount)?;
        if Self::balance(env.clone()) - Self::locked(env.clone()) < amount {
            return Err(Error::InsufficientFreeBalance);
        }
        Ok(month)
    }

    /// Charge a payment that passed `check_limits` to every counter, then send it.
    /// EFFECTS before the INTERACTION: if the transfer panics, the whole transaction reverts
    /// and the accounting is rolled back with it.
    #[allow(clippy::too_many_arguments)]
    fn settle(
        env: &Env,
        cfg: &Config,
        agent: &Address,
        spender: Spender,
        task_id: u64,
        to: &Address,
        amount: i128,
        month: u32,
    ) {
        Self::record_window_spend(env, amount);
        Self::record_month_spend(env, to, amount, month);
        Self::record_task_spend(env, task_id, amount);
        if let Spender::Budgeted(mut b) = spender {
            b.spent += amount;
            Self::store_budget(env, agent, &b);
        }
        // An approved payee that is being used stays alive (L1). A reputation-gated or
        // one-off payee has no entry to keep.
        let payee_key = DataKey::Payee(to.clone());
        if env.storage().persistent().has(&payee_key) {
            Self::keep(env, &payee_key);
        }

        token::TokenClient::new(env, &cfg.token).transfer(
            &env.current_contract_address(),
            to,
            &amount,
        );
        env.events().publish(
            (symbol_short!("paid"), task_id, agent.clone()),
            (to.clone(), amount),
        );
    }

    fn store_budget(env: &Env, agent: &Address, budget: &Budget) {
        let key = DataKey::Budget(agent.clone());
        env.storage().persistent().set(&key, budget);
        let left = budget
            .valid_until
            .saturating_sub(env.ledger().timestamp());
        Self::keep_until(env, &key, left);
    }

    /// The agents whose budget is still running. The others stop being agents here: their
    /// entry goes, and so does every payment of theirs still waiting — a question from a key
    /// that is no longer an agent must not come back to life if the key is given a budget
    /// again.
    fn without_expired(env: &Env, agents: Vec<Address>, now: u64) -> Vec<Address> {
        let mut live = Vec::new(env);
        for agent in agents.iter() {
            match Self::budget(env.clone(), agent.clone()) {
                Some(b) if now < b.valid_until => live.push_back(agent),
                _ => {
                    env.storage()
                        .persistent()
                        .remove(&DataKey::Budget(agent.clone()));
                    Self::drop_holds(env, Some(&agent));
                }
            }
        }
        env.storage().instance().set(&DataKey::Agents, &live);
        live
    }

    /// Record a payment that waits for an answer. Holds whose time has passed are cleared
    /// first, so a stale question never takes a live one's place.
    fn open_hold(
        env: &Env,
        agent: &Address,
        to: &Address,
        amount: i128,
        task_id: u64,
        new_payee: bool,
    ) -> Result<u64, Error> {
        let now = env.ledger().timestamp();
        let mut live: Vec<HoldRef> = Vec::new(env);
        let mut mine = 0_u32;
        for h in Self::holds(env.clone()).iter() {
            if h.expires > now {
                if h.agent == *agent {
                    mine += 1;
                }
                live.push_back(h);
            } else {
                env.storage().persistent().remove(&DataKey::Hold(h.id));
            }
        }
        if live.len() >= MAX_OPEN_HOLDS || mine >= MAX_HOLDS_PER_AGENT {
            return Err(Error::TooManyHolds);
        }

        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextHoldId)
            .unwrap_or(0);
        let expires = now + HOLD_SECONDS;
        let key = DataKey::Hold(id);
        env.storage().persistent().set(
            &key,
            &Hold {
                agent: agent.clone(),
                to: to.clone(),
                amount,
                task_id,
                created: now,
                expires,
                new_payee,
            },
        );
        Self::keep_until(env, &key, HOLD_SECONDS);
        live.push_back(HoldRef {
            id,
            agent: agent.clone(),
            expires,
        });
        env.storage().instance().set(&DataKey::OpenHolds, &live);
        env.storage().instance().set(&DataKey::NextHoldId, &(id + 1));
        env.events().publish(
            (symbol_short!("held"), id, agent.clone()),
            (to.clone(), amount, new_payee),
        );
        Ok(id)
    }

    /// Forget one hold: its entry and its place in the list.
    fn close_hold(env: &Env, id: u64) {
        env.storage().persistent().remove(&DataKey::Hold(id));
        let mut rest: Vec<HoldRef> = Vec::new(env);
        for h in Self::holds(env.clone()).iter() {
            if h.id != id {
                rest.push_back(h);
            }
        }
        env.storage().instance().set(&DataKey::OpenHolds, &rest);
    }

    /// Forget every hold of `agent`, or every hold when no agent is named.
    fn drop_holds(env: &Env, agent: Option<&Address>) {
        let mut rest: Vec<HoldRef> = Vec::new(env);
        for h in Self::holds(env.clone()).iter() {
            if agent.is_some_and(|a| *a != h.agent) {
                rest.push_back(h);
            } else {
                env.storage().persistent().remove(&DataKey::Hold(h.id));
            }
        }
        env.storage().instance().set(&DataKey::OpenHolds, &rest);
    }

    /// Sum of the trailing hourly buckets — the rolling window. ~25 persistent
    /// reads per spend; fits comfortably inside the per-tx entry limits (verified
    /// live), and a bucket inside the window can never be archived (see DataKey).
    ///
    /// 25 buckets, not 24, and that is the whole point: spend is charged to the
    /// bucket of the hour it LANDS in, so a spend at second 3599 of hour N sits in
    /// bucket N. Summing `[N-23 ..= N]` dropped it at the start of hour N+24, i.e.
    /// after 23h00m01s — enough for a compromised agent to spend 2x the daily limit
    /// inside one wall-clock day. Summing `[N-24 ..= N]` holds every spend for
    /// 24-25h instead: never less than the advertised day, only ever more.
    fn rolling_spent(env: &Env) -> i128 {
        let now_hour = env.ledger().timestamp() / SECONDS_PER_HOUR;
        let start = now_hour.saturating_sub(WINDOW_HOURS);
        let mut total = 0_i128;
        let mut h = start;
        while h <= now_hour {
            let bucket: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::HourSpent(h))
                .unwrap_or(0);
            total += bucket;
            h += 1;
        }
        total
    }

    fn record_window_spend(env: &Env, amount: i128) {
        let hour = env.ledger().timestamp() / SECONDS_PER_HOUR;
        let bucket: i128 = env
            .storage()
            .persistent()
            .get(&DataKey::HourSpent(hour))
            .unwrap_or(0);
        env.storage()
            .persistent()
            .set(&DataKey::HourSpent(hour), &(bucket + amount));
    }

    /// The per-task attribution ledger, kept alive when it is written (L1).
    fn record_task_spend(env: &Env, task_id: u64, amount: i128) {
        let key = DataKey::TaskSpent(task_id);
        let spent = Self::task_spent(env.clone(), task_id);
        env.storage().persistent().set(&key, &(spent + amount));
        Self::keep(env, &key);
    }

    /// The payee's monthly cap, then the treasury's monthly limit. Returns the month the
    /// spend belongs to so the caller records it under the same key it was checked against.
    fn check_month_limits(env: &Env, to: &Address, amount: i128) -> Result<u32, Error> {
        let month = month_of(env.ledger().timestamp());
        let cap = Self::payee_cap(env.clone(), to.clone());
        if cap > 0 && Self::payee_spent(env.clone(), to.clone(), month) + amount > cap {
            return Err(Error::ExceedsPayeeCap);
        }
        let limit = Self::monthly_limit(env.clone());
        if limit > 0 && Self::month_spent(env.clone(), month) + amount > limit {
            return Err(Error::ExceedsMonthlyLimit);
        }
        Ok(month)
    }

    /// Charged whether or not a limit is set today, so a limit set mid-month counts what the
    /// month already moved instead of starting from zero.
    fn record_month_spend(env: &Env, to: &Address, amount: i128, month: u32) {
        let total = DataKey::MonthSpent(month);
        let per_payee = DataKey::PayeeSpent(to.clone(), month);
        let store = env.storage().persistent();
        store.set(&total, &(Self::month_spent(env.clone(), month) + amount));
        store.set(
            &per_payee,
            &(Self::payee_spent(env.clone(), to.clone(), month) + amount),
        );
        store.extend_ttl(&total, MONTH_TTL_THRESHOLD, MONTH_TTL_EXTEND_TO);
        store.extend_ttl(&per_payee, MONTH_TTL_THRESHOLD, MONTH_TTL_EXTEND_TO);
        // A payee's cap is kept alive by the payments it governs, like the approval beside it
        // (L1): a cap written once and never touched again must not be the entry that lapses.
        let cap = DataKey::PayeeCap(to.clone());
        if store.has(&cap) {
            Self::keep(env, &cap);
        }
    }

    /// Whether a policy is one the whole system can honour — the single gate used by both
    /// the constructor and `set_limits`, so a treasury cannot be walked past it later.
    ///
    /// Beyond the obvious (positive, per-payment not above daily), the daily limit must stay
    /// within what the compliance circuit can attest to; see `MAX_BATCH`. The product
    /// cannot overflow: callers are bounded by the verifier's 64-bit range check on
    /// `per_task_limit`, and 16 * 2^64 is far inside i128.
    fn limits_are_coherent(daily_limit: i128, per_task_limit: i128) -> bool {
        daily_limit > 0
            && per_task_limit > 0
            && per_task_limit <= daily_limit
            && daily_limit <= MAX_BATCH.saturating_mul(per_task_limit)
    }

    /// Whitelist OR earned-reputation gate. See `set_reputation_policy`.
    fn payee_allowed(env: &Env, to: &Address) -> Result<(), Error> {
        if Self::is_payee(env.clone(), to.clone()) {
            return Ok(());
        }
        let registry: Option<Address> = env.storage().instance().get(&DataKey::RepRegistry);
        let min: i128 = env
            .storage()
            .instance()
            .get(&DataKey::MinReputation)
            .unwrap_or(0);
        match registry {
            Some(reg) if min > 0 => {
                let score = ReputationClient::new(env, &reg).reputation_of(to);
                if score >= min {
                    Ok(())
                } else {
                    Err(Error::BelowReputationThreshold)
                }
            }
            _ => Err(Error::PayeeNotWhitelisted),
        }
    }
}

/// The UTC calendar month of a ledger timestamp, as `year * 12 + (month - 1)`.
///
/// Howard Hinnant's `civil_from_days`, restricted to non-negative days (ledger time is never
/// before 1970). Pure integer arithmetic: no host call, no calendar table to keep current.
pub fn month_of(timestamp: u64) -> u32 {
    let z = timestamp / SECONDS_PER_DAY + 719_468; // days since 0000-03-01
    let era = z / 146_097;
    let doe = z - era * 146_097; // [0, 146096]
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365], March-based
    let mp = (5 * doy + 2) / 153; // [0, 11], March = 0
    let month = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    (year * 12 + (month - 1)) as u32
}

mod test;
mod test_v4;
mod test_v5;
