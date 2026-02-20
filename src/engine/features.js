export function splitFlow(trades) {
  let buy = 0, sell = 0;
  for (const t of trades) {
    const notional = t.amount * t.price;
    if (t.side === 'buy') buy += notional;
    else sell += notional;
  }
  return { buy, sell, delta: buy - sell };
}
