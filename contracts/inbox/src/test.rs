use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    IntoVal,
};

struct Setup {
    env: Env,
    owner: Address,
    inbox: Address,
    token: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    let owner = Address::generate(&env);
    let inbox = env.register(Inbox, (owner.clone(),));
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    env.mock_all_auths();
    StellarAssetClient::new(&env, &token).mint(&inbox, &100);
    env.set_auths(&[]);
    Setup { env, owner, inbox, token }
}

fn payout_signed_by(s: &Setup, signer: &Address, to: &Address, amount: i128) -> bool {
    InboxClient::new(&s.env, &s.inbox)
        .mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.inbox,
                fn_name: "payout",
                args: (s.token.clone(), to.clone(), amount).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_payout(&s.token, to, &amount)
        .is_ok()
}

#[test]
fn owner_can_pay_out() {
    let s = setup();
    let bank = Address::generate(&s.env);
    assert!(payout_signed_by(&s, &s.owner, &bank, 60));
    let token = TokenClient::new(&s.env, &s.token);
    assert_eq!(token.balance(&bank), 60);
    assert_eq!(token.balance(&s.inbox), 40);
}

#[test]
fn nobody_else_can_pay_out() {
    let s = setup();
    let client = Address::generate(&s.env);
    assert!(!payout_signed_by(&s, &client, &client, 60));
    assert_eq!(TokenClient::new(&s.env, &s.token).balance(&s.inbox), 100);
}

#[test]
fn zero_and_negative_amounts_are_refused() {
    let s = setup();
    for amount in [0, -5] {
        assert!(!payout_signed_by(&s, &s.owner, &s.owner, amount));
    }
}

#[test]
fn cannot_pay_out_more_than_it_holds() {
    let s = setup();
    assert!(!payout_signed_by(&s, &s.owner, &s.owner, 101));
    assert_eq!(TokenClient::new(&s.env, &s.token).balance(&s.inbox), 100);
}
