# client addresses

send a link, get paid in dollars, and send it to your bank. every payment arrives with the client's name on it.

built on stellar testnet for stellar hacks: full orbit.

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

open http://localhost:4000. the first start takes about 30 seconds: it makes a testnet account for the freelancer and deploys their contract. both are saved in `data/`, so later starts are instant.

1. press "new client", give them a name and an amount, and copy their link.
2. open the link. that is the page your client sees.
3. pay it either way:
   - **pay with test money**: no wallet needed. a brand new testnet account pays, in about 20 seconds.
   - **connect to pay**: your own varial (formerly freighter) wallet, switched to test net. if it has no test USDC you approve twice: once to get some for free, once to pay.
4. go back to your clients. the payment is already under the right name.

clients never pay network fees. the app covers them, so all a client spends is USDC.

the app only answers on your own computer.

## check it yourself

```
npm run check
```

it makes its own testnet accounts, deploys the contract, pays three client addresses (exact, short and extra), restarts, and sends 8 test USDC to stellar's test bank service. it takes a minute or two, and every line links to the real testnet transaction.

`npm test` runs the payment record and server tests. `cargo test` in `contracts/inbox` runs the contract tests.

`npm run check:freighter` opens a page to pay a client address from your own varial (formerly freighter) wallet on test net. real varial payments, each matched to its client: [from that page](https://stellar.expert/explorer/testnet/tx/da7508fa9fb9ce58acfb79ba8b5ac01989a86ff19fc8a23c9520217f27fe3dfb) and [from a client link](https://stellar.expert/explorer/testnet/tx/bfeacd4d9a54a3ec18f683c10e5e80e46f80b1c1c7fa7578ab49a9b4a12e93e9).

## proof on testnet

- the contract: [CB7OOH...FEFR](https://stellar.expert/explorer/testnet/contract/CB7OOHAMKKN6KNQGTKXTKDMS2FUXH45T5XUOX6KOOCOAEM7SMLFFFEFR)
- a client paid from a real varial wallet, and our account paid the fee: [transaction](https://stellar.expert/explorer/testnet/tx/ad7df802221ed355b5698fa3649d42234a0e0ef42f7cb6440cfb3b1f213c6867)
- a client who had paid part paid the rest, from a real varial wallet: [transaction](https://stellar.expert/explorer/testnet/tx/bfeacd4d9a54a3ec18f683c10e5e80e46f80b1c1c7fa7578ab49a9b4a12e93e9)
- 3 USDC sent to the test bank: [transaction](https://stellar.expert/explorer/testnet/tx/4241e170bf894af76f94529064ec59817011691860bb95d6ff8aa6c4076ce175)

every copy of the app deploys its own contract, so yours will have a different address.

## how it works

- **contract** (`contracts/inbox`): holds the money. anyone can pay in, only the owner can pay out.
- **client address** (`src/stellar.ts`): the contract's address with a random client id inside it.
- **watcher** (`src/watcher.ts`): reads USDC transfers into the contract and gets the client id from each one.
- **record** (`src/store.ts`): saves every payment on disk, since stellar's public servers only keep about a week of events.
- **freelancer** (`src/freelancer.ts`): sets the account up once, then picks up where it stopped, even in the middle of a bank transfer.
- **payments** (`src/payments.ts`): what a client's link can do. it sends only the exact transaction it prepared, one at a time for each client, and asks only for what is still owed.
- **server and screens** (`src/server.ts`, `public/`): the app, with no framework and nothing to build.
- **bank** (`src/bank.ts`): logs in and withdraws through stellar's standards for bank services (SEP-10 and SEP-24).

## what is not real yet

- the bank is stellar's public test bank. it takes 10% and at most 10 USDC at a time, and pays nobody.
- its bank form is filled in by our code, using an endpoint only the test bank has. a real bank service would show its own form.
- the freelancer's testnet key is made by the app and kept in `data/` on your computer. fine for test money, not for real money.
- client links open only on the computer running the app. sending them to real clients needs it hosted.
- the app pays every client's network fee from free testnet accounts. with real money that needs a funded account and a spending limit.
- "pay with test money" and the free test USDC exist only because this is testnet.

## the business

getting paid is free. the plan is to take 0.5% when a freelancer sends money to their bank. this demo does not charge it yet.

## status

- [x] engine: contract, client addresses, payment matching, bank withdrawal
- [x] the freelancer's screens
- [x] the client's payment page
- [x] one-command demo

everything here runs on testnet. no real money moves.
