import { ELEMENTS } from "./elements.js";

// Oxide weight percents (per Bob Downs, "Oxide weight percent calculations",
// 11/9/2026). Each cation is reported as its neutral oxide instead of as a
// bare atom:
//   M1+ -> M2O    M2+ -> MO    M3+ -> M2O3    M4+ -> MO2
//   M5+ -> M2O5   M6+ -> MO3  (and so on: odd valence v -> M2Ov, even -> MO(v/2))
// so e.g. Na in NaPb2(CO3)2(OH) becomes 0.5 Na2O and H becomes 0.5 H2O.
//
// The oxides are built from the cation amounts alone; the formula's own O
// amount isn't used. When the formula charge balances they use exactly its
// O; when it's off by a little (|net charge| <= 0.03, per Bob Downs
// 11/30/2026; anything further off is left as is) the oxides' O differs
// from the formula's, and the percents are taken against the oxides' own
// summed mass so they still add up to 100. Anything else gets no oxide
// table (null): a net charge beyond 0.03, any other negatively charged atom
// (F, Cl, S2-…), peroxide-style O (a valence other than -2), a fractional or
// unknown cation valence, an unrecognized element, or a native element/metal.
export const OXIDE_CHARGE_TOLERANCE = 0.03;

function oxideFormula(symbol, valence) {
  const metalCount = valence % 2 ? 2 : 1;
  const oxygenCount = valence % 2 ? valence : valence / 2;
  const sub = (n) => (n === 1 ? "" : `_${n}_`);
  return `${symbol}${sub(metalCount)}O${sub(oxygenCount)}`;
}

export function computeOxides(result) {
  if (!result || result.isRange || result.isMetallic) return null;
  if (Math.abs(result.netCharge) > OXIDE_CHARGE_TOLERANCE + 1e-9) return null;
  if (!result.totalMass) return null;

  // ELEMENTS is overwritten by the ODR element table once it loads, so O's
  // weight is read now rather than when this module is imported.
  const oWeight = ELEMENTS.O.weight;
  const oxides = [];
  const bySignature = new Map();
  let hasOxygen = false;
  for (const a of result.atoms) {
    if (!a.count) continue;
    if (!a.known || !a.weight) return null;
    if (a.symbol === "O") {
      if (a.valence !== -2) return null;
      hasOxygen = true;
      continue;
    }
    if (typeof a.valence !== "number" || !Number.isInteger(a.valence) || a.valence <= 0) return null;
    const key = `${a.symbol}|${a.valence}`;
    let oxide = bySignature.get(key);
    if (!oxide) {
      const metalCount = a.valence % 2 ? 2 : 1;
      const oxygenCount = a.valence % 2 ? a.valence : a.valence / 2;
      oxide = {
        symbol: a.symbol,
        valence: a.valence,
        formula: oxideFormula(a.symbol, a.valence),
        metalCount,
        cationWeight: a.weight,
        weight: metalCount * a.weight + oxygenCount * oWeight,
        count: 0,
      };
      bySignature.set(key, oxide);
      oxides.push(oxide);
    }
    oxide.count += a.count / oxide.metalCount;
  }
  if (!hasOxygen || oxides.length === 0) return null;

  // Against the oxides' own summed mass: the formula mass when it charge
  // balances, otherwise the mass with the O the cations call for.
  const oxideMass = oxides.reduce((s, o) => s + o.count * o.weight, 0);
  const rows = oxides.map((o) => ({
    ...o,
    totalMass: o.count * o.weight,
    percent: (o.count * o.weight * 100) / oxideMass,
  }));

  // Shown percents are rounded (not truncated) to 3 decimals, which can leave
  // their sum a few thousandths off 100.000. Per Bob Downs, that leftover goes
  // to the oxide of the lightest cation: light atoms have the fewest electrons,
  // so theirs is the least accurately measured value; heavy atoms are the
  // easiest. Worked in integer thousandths so float error can't creep back in.
  const thousandths = rows.map((o) => Math.round(o.percent * 1000));
  const leftover = 100000 - thousandths.reduce((s, n) => s + n, 0);
  let lightest = 0;
  rows.forEach((o, i) => {
    if (o.cationWeight < rows[lightest].cationWeight) lightest = i;
  });
  thousandths[lightest] += leftover;
  return rows.map((o, i) => ({ ...o, displayPercent: thousandths[i] / 1000 }));
}

// The oxides' summed mass (g/mol): the formula mass when it charge balances.
export const oxideTotalMass = (oxides) => oxides.reduce((s, o) => s + o.totalMass, 0);
