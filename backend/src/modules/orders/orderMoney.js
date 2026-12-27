export const toPaise = (rupees) => Math.round(Number(rupees) * 100);

/** Total and commission split for an order. Returns rupees, rounded to paise. */
export function splitAmounts({ unitPrice, quantity, commissionPercent }) {
  const totalPaise = toPaise(unitPrice) * quantity;
  const commissionPaise = Math.round((totalPaise * commissionPercent) / 100);
  return {
    total: totalPaise / 100,
    commissionPercent,
    commissionAmount: commissionPaise / 100,
    sellerAmount: (totalPaise - commissionPaise) / 100,
  };
}
