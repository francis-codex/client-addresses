#![no_std]
//! Holds what every client pays, for one freelancer.
//!
//! Clients never call this contract. They send a token to one of its `W...`
//! addresses, and the token's own transfer event carries the client id.
//! The only thing the contract does is guard the way out.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::TokenClient, Address, Env,
};

const DAY: u32 = 17_280; // ledgers, at about 5 seconds each

#[contracttype]
enum Key {
    Owner,
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
}

#[contract]
pub struct Inbox;

#[contractimpl]
impl Inbox {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&Key::Owner, &owner);
    }

    pub fn owner(env: Env) -> Address {
        env.storage().instance().get(&Key::Owner).unwrap()
    }

    /// Moves money out. Only the owner can sign for this.
    pub fn payout(env: Env, token: Address, to: Address, amount: i128) -> Result<(), Error> {
        Self::owner(env.clone()).require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().extend_ttl(7 * DAY, 30 * DAY);
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
        Ok(())
    }
}

#[cfg(test)]
mod test;
