#!/bin/bash
# Waits for the deployer to be funded on Robinhood Chain mainnet, then deploys the vault, verifies it,
# tops the bots up with gas and records VAULT/NETWORK in .env. Starting the bots is a separate step.
set -u
cd "$(dirname "$0")/.."
RPC=https://rpc.mainnet.chain.robinhood.com
DEPLOYER=0xdAFdB84788ADa3Fa4d7d012FE9Ca063E880d85E5
MIN_WEI=1500000000000000   # 0.0015 ETH (~$2): deploy + about a day of renewals
while true; do
  bal=$(cast balance $DEPLOYER --rpc-url $RPC 2>/dev/null || echo 0)
  echo "$(date +%T) deployer balance $(cast from-wei $bal 2>/dev/null) ETH"
  [ "$(node -e "console.log(BigInt('$bal') >= BigInt('$MIN_WEI') ? 1 : 0)")" = 1 ] && break
  sleep 30
done
set -a; . ./.env; set +a
out=$(forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --slow 2>&1); echo "$out" | tail -25
vault=$(echo "$out" | grep -oE "vault +0x[0-9a-fA-F]{40}" | grep -oE "0x[0-9a-fA-F]{40}" | head -1)
[ -z "$vault" ] && { echo "DEPLOY FAILED"; exit 1; }
grep -q "^VAULT=" .env && sed -i "s/^VAULT=.*/VAULT=$vault/" .env || echo "VAULT=$vault" >> .env
grep -q "^NETWORK=" .env && sed -i "s/^NETWORK=.*/NETWORK=mainnet/" .env || echo "NETWORK=mainnet" >> .env
echo "VAULT $vault"
forge verify-contract $vault src/FencedVault.sol:FencedVault --chain 4663 --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ --guess-constructor-args --rpc-url $RPC 2>&1 | tail -3
left=$(cast balance $DEPLOYER --rpc-url $RPC)
# keep 0.0001 for the deployer, give wren (keeper) 0.0001, split the rest between the two replicas
read rk wr <<<"$(node -e "const l=BigInt('$left'),keep=100000000000000n,wren=100000000000000n;const r=l>keep+wren?(l-keep-wren)/2n:0n;console.log(r.toString(),wren.toString())")"
echo "gas top-up: rook/brann $(cast from-wei $rk) ETH each, wren $(cast from-wei $wr) ETH"
for who in ROOK BRANN WREN; do
  amt=$rk; [ $who = WREN ] && amt=$wr
  to=$(cast wallet address --private-key $(eval echo \$${who}_KEY))
  cast send $to --value $amt --private-key $PRIVATE_KEY --rpc-url $RPC 2>&1 | grep -E "^status|transactionHash" | tr -s ' '
done
echo AUTODEPLOY_DONE
