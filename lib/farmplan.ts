// Farm plans: seven concrete steps per board row, each with what it costs
// and how long it takes. The steps are built from the protocol's own
// snapshot fields — its category, its chains, its TVL tier — so a lending
// protocol's plan says to supply and borrow while a DEX's says to swap
// and add liquidity, and the dollar sizes follow the TVL tier. Gas
// figures are stated estimates at the snapshot date, not quotes: the
// snapshot carries no fee data.
//
// Set-aside rows get a different plan: they are products of a token that
// already trades, so there is no own-token launch to farm, and the steps
// say what to do instead.

import { ageYears, isSetAside, setAsideReason, type Protocol } from './snapshot.ts';

/** How much capital the plan sizes for, by TVL tier. */
export function farmSizeUsd(p: Protocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 2000;
  if (p.tvl_usd >= 250_000_000) return 1000;
  if (p.tvl_usd >= 50_000_000) return 500;
  return 200;
}

/** Stated gas estimate per transaction on a chain, in dollars. */
export function gasUsd(chain: string): number {
  const table: Record<string, number> = {
    Ethereum: 4.5,
    Arbitrum: 0.35,
    Base: 0.15,
    Solana: 0.01,
    'BNB Chain': 0.1,
    Polygon: 0.05,
    Avalanche: 0.3,
    Optimism: 0.2,
    Gnosis: 0.05,
    Linea: 0.1,
    Scroll: 0.15,
    zkSync: 0.2,
    Blast: 0.1,
    Mantle: 0.05,
  };
  return table[chain] ?? 0.5;
}

const money = (n: number): string => (n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : `$${n}`);

function primaryChain(p: Protocol): string {
  return p.chains[0] ?? 'Ethereum';
}

/** Three category-specific middle steps: what to actually do on the protocol. */
function categoryActions(p: Protocol, size: number, gas: number): string[] {
  const n = p.name;
  const cat = p.category ?? 'Uncategorised';
  const g = `$${gas.toFixed(2)}`;
  switch (cat) {
    case 'Lending':
      return [
        `Supply ${money(size)} of stablecoins to ${n} as lending collateral; the supply transaction takes about 2 minutes and roughly ${g} in gas, and the position starts earning supply yield at once.`,
        `Borrow 40-50% of the supplied value in a second asset, keeping the health factor above 1.8; the borrow costs about ${g} in gas and the interest accrues hourly, so check the rate weekly.`,
        `Repay a small slice of the loan and re-supply it once a month to show a full borrow-repay cycle; each cycle is two transactions, about ${g} each, and under 10 minutes.`,
      ];
    case 'Dexs':
      return [
        `Swap ${money(Math.round(size * 0.4))} into a second asset on ${n} in two or three separate trades across different days, so the history shows repeat usage; each swap is about ${g} in gas and a minute to confirm.`,
        `Add ${money(Math.round(size * 0.6))} as liquidity to the protocol's largest pool and hold the LP position for at least four weeks; depositing costs about ${g} in gas and the position earns trading fees while it sits.`,
        `Collect the LP fees once and re-add them to the same pool instead of withdrawing; the claim and re-deposit are two transactions of about ${g} each and take under 15 minutes.`,
      ];
    case 'Yield':
    case 'Yield Aggregator':
      return [
        `Deposit ${money(size)} into ${n}'s highest-TVL vault and leave it staked for at least four weeks; the deposit is one transaction of about ${g} in gas and the vault compounds yield automatically.`,
        `Claim the vault's rewards once after two weeks and re-deposit them into the same vault; the claim plus deposit cost about ${g} each and take roughly 10 minutes in total.`,
        `Move a quarter of the position to a second vault on the same protocol in week six to show breadth; the move is two transactions, about ${g} each, and the combined position stays above ${money(Math.round(size * 0.75))}.`,
      ];
    case 'RWA':
      return [
        `Complete any identity or allowlist check ${n} requires before depositing; allow one business day for approval and keep the confirmation email or receipt as proof of the account.`,
        `Subscribe ${money(size)} to the protocol's flagship real-world-asset product and hold it for at least one full distribution cycle; the subscription costs about ${g} in gas and the yield pays on the schedule the product states.`,
        `Reinvest the first distribution back into the same product rather than withdrawing it; the reinvestment is one transaction of about ${g} and under 10 minutes, and it doubles the on-chain history.`,
      ];
    case 'Derivatives':
      return [
        `Open a small hedged perpetual position on ${n} with ${money(Math.round(size * 0.5))} of margin, sized so a 10% move cannot liquidate it; opening costs about ${g} in gas and two minutes to fill.`,
        `Close half the position after a week and reopen it the next day to build a trade history; each close and reopen is about ${g} in gas and the round trip takes under 15 minutes of active time.`,
        `Provide ${money(Math.round(size * 0.5))} as margin to a second market on the same protocol in week four; funding a second market costs about ${g} and shows the account uses more than one product.`,
      ];
    case 'CDP':
      return [
        `Lock ${money(size)} of collateral in ${n}'s vault and mint stablecoins against it at no more than 40% of the collateral value; minting costs about ${g} in gas and the collateral ratio is visible on the dashboard.`,
        `Use the minted stablecoins in the protocol's own ecosystem for a week — supply them to its savings or stability pool — then repay a quarter of the debt; each step is about ${g} in gas.`,
        `Top up the collateral once if the ratio drifts below 200%, and keep the position open for at least six weeks; topping up is one transaction of about ${g} and five minutes.`,
      ];
    case 'Restaking':
    case 'Staking Pool':
      return [
        `Stake ${money(size)} through ${n} and keep it staked for at least eight weeks; the stake is one transaction of about ${g} in gas and rewards start accruing from the next epoch.`,
        `Delegate the staked position to an operator with a long uptime record if the protocol offers a choice; delegation costs about ${g} in gas and takes five minutes, and it is reversible.`,
        `Claim the staking rewards once a month and re-stake them instead of withdrawing; each claim and re-stake is about ${g} in gas and under 15 minutes, and compounding is what the history shows.`,
      ];
    case 'Payments':
      return [
        `Use ${n} to pay ${money(Math.round(size * 0.25))} across three or more separate payments in the first month — real payments, not self-transfers — keeping each receipt; each payment costs about ${g} in gas.`,
        `Hold a working balance of at least ${money(Math.round(size * 0.5))} in the protocol for six weeks so the account reads as an active user rather than a passer-through; the balance earns nothing extra but costs nothing to hold.`,
        `Route one recurring payment, such as a monthly subscription, through ${n} in month two; setting it up takes about 20 minutes once, and each run costs about ${g} in gas.`,
      ];
    case 'Insurance':
      return [
        `Buy cover for ${money(size)} of deposits on ${n} for a 90-day term, paying the premium the protocol quotes; the purchase is one transaction of about ${g} in gas plus the premium itself.`,
        `Provide ${money(Math.round(size * 0.5))} as cover capital to a second pool on the same protocol to show both sides of the market; supplying capital costs about ${g} and earns the pool's underwriting yield.`,
        `Renew or extend the cover once before it lapses instead of letting it expire; the renewal is one transaction of about ${g} and keeps the coverage history unbroken.`,
      ];
    case 'Risk Curators':
      return [
        `Allocate ${money(size)} to the largest curated vault on ${n} and note which curator manages it; the deposit costs about ${g} in gas and the vault's strategy is published on the protocol's page.`,
        `Check the curator's allocation report once a month and, if the vault's strategy changes materially, move a quarter of the position to a second curator's vault; each move is about ${g} in gas.`,
        `Leave the position untouched for at least eight weeks after the first deposit; curated vaults reward patience, and the only recurring cost is the monthly five-minute check.`,
      ];
    case 'Basis Trading':
      return [
        `Deposit ${money(size)} into ${n}'s basis vault and hold it through at least one full funding cycle, about four weeks; the deposit costs about ${g} in gas and the vault earns the funding-rate spread.`,
        `Withdraw a quarter of the position in week five and re-deposit it the following week to show an active cycle; the withdrawal and deposit are about ${g} each and take under 15 minutes.`,
        `Read the vault's funding-rate report monthly and pause deposits if the rate turns negative for two weeks running; pausing costs nothing and the position keeps earning until you withdraw.`,
      ];
    case 'CeDeFi':
      return [
        `Create the account ${n} requires and pass its verification, allowing one business day; keep the approval receipt, since centralised rails check identity before any deposit is possible.`,
        `Deposit ${money(size)} through the protocol's centralised on-ramp and deploy it into its main yield product; the deposit costs about ${g} in on-chain gas plus whatever the ramp charges to convert.`,
        `Withdraw a small test amount in week two to confirm the off-ramp works, then re-deposit it; the test round trip costs about ${g} in gas and proves the exit before any larger sum is committed.`,
      ];
    case 'Onchain Capital Allocator':
      return [
        `Allocate ${money(size)} to ${n}'s flagship allocator vault and record the allocation thesis the protocol publishes; the deposit costs about ${g} in gas and takes about five minutes.`,
        `Review the allocator's monthly report and rebalance a quarter of the position if it moves into a new strategy; each rebalance is one transaction of about ${g} and ten minutes.`,
        `Keep the allocation in place for at least two reporting cycles, about eight weeks, so the history shows a holder rather than a depositor who left in week one.`,
      ];
    case 'Stablecoin Wrapper':
      return [
        `Wrap ${money(size)} of the underlying stablecoin through ${n} and hold the wrapped form for at least four weeks; wrapping costs about ${g} in gas and the wrapped token is usable across the protocol's partners.`,
        `Use the wrapped asset in one partner protocol — supply it as collateral or add it to a pool — for two weeks; the extra step is one transaction of about ${g} and shows the wrapper being used, not parked.`,
        `Unwrap a quarter of the position in week six and re-wrap it the next day to complete a full cycle; the pair of transactions costs about ${g} each and under 15 minutes.`,
      ];
    case 'Collateral Markets':
      return [
        `Supply ${money(size)} of collateral to ${n}'s largest market and keep the loan-to-value below 50%; the supply is one transaction of about ${g} in gas and starts earning supply yield at once.`,
        `Borrow a small amount against the collateral and repay it within two weeks to complete a full borrow cycle; the borrow and repay are about ${g} each and the interest for the fortnight is a few dollars.`,
        `Repeat the supply-borrow-repay cycle once a month for three months, increasing the supplied amount slightly each time; each cycle is under 30 minutes of active time.`,
      ];
    case 'Governance Incentives':
      return [
        `Lock or delegate ${money(size)} of value in ${n}'s governance system for the longest term you can accept, at least eight weeks; locking costs about ${g} in gas and voting power starts at once.`,
        `Vote on at least two live proposals in the first month and keep a record of the votes; each vote is about ${g} in gas and five minutes, and participation is the behaviour these systems reward.`,
        `Claim the governance incentives once a month and re-lock them instead of selling; each claim and re-lock is about ${g} in gas and under 15 minutes.`,
      ];
    case 'Chain':
      return [
        `Bridge ${money(size)} onto ${n}'s chain and use its native applications for everyday transactions for a month; the bridge costs about ${g} in gas and the first week of activity establishes the account.`,
        `Delegate or stake ${money(Math.round(size * 0.5))} to a validator or staking pool on the chain and leave it for at least eight weeks; staking costs about ${g} and the rewards accrue per epoch.`,
        `Use two or more native applications — a swap and a lending market, for example — at least once a week; each use is about ${g} in gas and ten minutes, and breadth across apps is what chain-level programs look for.`,
      ];
    default:
      return [
        `Open ${n} on ${primaryChain(p)} and use its main feature with ${money(Math.round(size * 0.5))} for the first time, keeping the transaction receipt; the first use costs about ${g} in gas and ten minutes.`,
        `Return once a week for eight weeks and repeat the core action with a similar amount, varying the size slightly each time so the history reads as real usage; each visit is about ${g} in gas and 15 minutes.`,
        `Try a second feature of ${n} in week four — a different pool, market or product on the same protocol — with ${money(Math.round(size * 0.25))}; the second feature costs about ${g} and shows breadth, not a single trick.`,
      ];
  }
}

/** Seven steps for a launch candidate: a protocol that records no token. */
export function candidatePlan(p: Protocol): string[] {
  const size = farmSizeUsd(p);
  const chain = primaryChain(p);
  const gas = gasUsd(chain);
  const age = ageYears(p, Date.parse('2026-11-14T00:00:00Z'));
  const ageText = age == null ? 'with no listing date in the snapshot' : `listed ${age.toFixed(1)} years ago`;
  return [
    `Set up a fresh wallet for ${p.name} alone and fund it with ${money(size)} in stablecoins on ${chain}; keep about $${Math.max(20, Math.round(gas * 10))} aside for gas, since each transaction on ${chain} costs roughly $${gas.toFixed(2)}.`,
    `Bridge the funds onto ${chain} if they are not there already, using the protocol's own bridge page or a bridge you have used before; bridging takes 10-30 minutes and the fee is a few dollars on top of gas.`,
    ...categoryActions(p, size, gas),
    `Come back once a week for at least eight weeks and repeat the core action, spending 15-30 minutes and about $${gas.toFixed(2)} in gas per visit; ${p.name} is ${ageText}, so a history of weeks, not a single day, is what counts.`,
    `Keep every transaction hash and a dated screenshot of each position; if a token is ever issued, claims usually open for a limited window, and the proof of months of use is what the claim checks. Never pay anyone who offers to claim for you.`,
  ];
}

/** Seven steps for a set-aside protocol: priced, but with nothing of its own to farm. */
export function setAsidePlan(p: Protocol): string[] {
  const reason = setAsideReason(p) ?? 'a product of a token that already trades';
  const size = farmSizeUsd(p);
  const chain = primaryChain(p);
  const gas = gasUsd(chain);
  return [
    `${p.name} is set aside because it is ${reason}; a token already trades for what it wraps or stakes, so there is no own-token launch to farm here and no points program to chase.`,
    `If you want the yield it offers, use it as a product: deposit ${money(size)} through its normal flow on ${chain}, which costs about $${gas.toFixed(2)} in gas and ten minutes, and collect the yield it pays.`,
    `Check what the underlying token is and whether its own protocol runs an incentives program; farm the parent protocol instead if it does, with the same ${money(size)} and a weekly cadence for eight weeks.`,
    `Do not buy the underlying token expecting a second airdrop from this wrapper: the value here is the product's yield, not a new launch, and the position should be sized for yield alone.`,
    `Keep the position for at least four weeks and withdraw a small test amount first to confirm the exit works; the test withdrawal costs about $${gas.toFixed(2)} and under 15 minutes.`,
    `Watch for the parent token's governance votes about this product once a month; a vote that changes fees or rewards is the only event that would change this plan, and reading it takes five minutes.`,
    `Record the deposit and withdrawal hashes; if the parent protocol ever announces a retroactive reward for users of this product, the dated history is the proof, but expect nothing — this row is priced for completeness, not for a launch.`,
  ];
}

export function farmPlan(p: Protocol): string[] {
  return isSetAside(p) ? setAsidePlan(p) : candidatePlan(p);
}
