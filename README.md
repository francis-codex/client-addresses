# client addresses

give every client their own payment address. know who paid, then send it to your bank.

built on stellar testnet for stellar hacks: full orbit. work in progress.

## the problem

a freelancer with five clients usually shares one address with all of them. when 3 USDC lands, someone has to work out who sent it. memos are meant to solve this, but clients forget them.

## the idea

stellar's protocol 30 lets one contract have a separate address for every id (`W...` addresses, CAP-84). so each client gets their own address, all of them pay into the same contract, and every payment arrives already labelled with the client it came from.

## status

- [ ] engine: contract, client addresses, payment matching, bank withdrawal
- [ ] the freelancer's screens
- [ ] the client's payment page
- [ ] one-command demo

everything here runs on testnet. no real money moves.
