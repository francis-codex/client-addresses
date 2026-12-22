# client addresses

give every client their own payment address. know who paid, then send it to your bank.

built on stellar testnet for stellar hacks: full orbit. work in progress.

## the problem

a freelancer with five clients usually shares one address with all of them. when 3 USDC lands, someone has to work out who sent it. memos are meant to solve this, but clients forget them.

## the idea

stellar's protocol 30 lets one contract have a separate address for every id (`W...` addresses, CAP-84). so each client gets their own address, all of them pay into the same contract, and every payment arrives already labelled with the client it came from.

## run it

needs node 22.18 or newer. no keys, no wallet and no money.

```
npm install
npm start
```

open http://localhost:4000. the first start takes about 30 seconds: it makes a testnet account for the freelancer and deploys their contract. both are saved in `data/`, so later starts are instant. the app only answers on your own computer.

## check it yourself

```
npm run check
```

it makes its own testnet accounts, deploys the contract, pays three client addresses (exact, short and extra), restarts, and sends 8 test USDC to stellar's test bank service. it takes a minute or two, and every line links to the real testnet transaction.

`npm test` runs the payment record and server tests. `cargo test` in `contracts/inbox` runs the contract tests.

`npm run check:freighter` opens a page to pay a client address from your own varial (formerly freighter) wallet on test net. a [real wallet payment](https://stellar.expert/explorer/testnet/tx/da7508fa9fb9ce58acfb79ba8b5ac01989a86ff19fc8a23c9520217f27fe3dfb) from that page, matched to its client. if varial is brand new it may warn about a low balance, because it has not seen its free test XLM yet: press "got it" and carry on.

## how it works

- **contract** (`contracts/inbox`): holds the money. anyone can pay in, only the owner can pay out.
- **client address** (`src/stellar.ts`): the contract's address with a random client id inside it.
- **watcher** (`src/watcher.ts`): reads USDC transfers into the contract and gets the client id from each one.
- **record** (`src/store.ts`): saves every payment on disk, since stellar's public servers only keep about a week of events.
- **freelancer** (`src/freelancer.ts`): sets the account up once, then picks up where it stopped, even in the middle of a bank transfer.
- **server and screens** (`src/server.ts`, `public/`): the app, with no framework and nothing to build.
- **bank** (`src/bank.ts`): logs in and withdraws through stellar's standards for bank services (SEP-10 and SEP-24).

## what is not real yet

- the bank is stellar's public test bank. it takes 10% and at most 10 USDC at a time, and pays nobody.
- its bank form is filled in by our code, using an endpoint only the test bank has. a real bank service would show its own form.

- the freelancer's testnet key is made by the app and kept in `data/` on your computer. fine for test money, not for real money.
- the link the app copies has no page behind it yet. the client's payment page is next.

## status

- [x] engine: contract, client addresses, payment matching, bank withdrawal
- [x] the freelancer's screens
- [ ] the client's payment page
- [ ] one-command demo

everything here runs on testnet. no real money moves.
