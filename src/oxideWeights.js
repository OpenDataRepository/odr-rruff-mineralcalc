import { ELEMENTS } from "./elements.js";

// Oxide weight percents (per Bob Downs, "Oxide weight percent calculations",
// 11/9/2026, modified for more than one anion 11/29/2026). Each cation is
// reported as its neutral oxide instead of as a bare atom:
//   M1+ -> M2O    M2+ -> MO    M3+ -> M2O3    M4+ -> MO2
//   M5+ -> M2O5   M6+ -> MO3  (and so on: odd valence v -> M2Ov, even -> MO(v/2))
// so e.g. Na in NaPb2(CO3)2(OH) becomes 0.5 Na2O and H becomes 0.5 H2O.
// Ammonium is the 1+ cation NH4 and becomes (NH4)2O.
//
// Any anion other than O (F, Cl, Br, S2-…) is added back as its bare atom,
// and the O its charge stands in for is taken away again as a negative
// "- O=X" row. Topaz Al2SiO4F2: Al2O3 + SiO2 gives Al2SiO5, so add F2 and
// remove one O:
//   Al2O3  1 | SiO2  1 | F  2 | - O=F2  -1
// One anion row and one "- O=X" row per anion, e.g. eddavidite
// Pb4+1.95Cu2+12.14O15.09(Br1.16Cl0.74): PbO2, CuO, Br, Cl, - O=Br2, - O=Cl2.
//
// The O itself is never read: the oxides carry exactly the O that the
// cations' charge calls for. So for a formula that charge balances the rows
// add up to the formula mass, and for one that is only near balanced
// (within BALANCE_TOLERANCE) they add up to a slightly different mass, and
// the percents are taken against that oxide total instead.
//
// No oxide table (null) for: a net charge further than BALANCE_TOLERANCE
// from zero, no O, O that isn't the main anion, peroxide-style O (a valence
// other than -2), a fractional, zero or unknown valence, an unrecognized
// element, or a native element/metal.
export const OXIDE_CHARGE_TOLERANCE = 0.03;

const sub = (n) => (n === 1 ? "" : `_${n}_`);

// M(v+) -> its oxide: odd valence pairs two M per v O, even one M per v/2 O.
function oxideParts(valence) {
  return valence % 2 ? { metalCount: 2, oxygenCount: valence } : { metalCount: 1, oxygenCount: valence / 2 };
}

const KIND_ORDER = { oxide: 0, anion: 1, oxygenEquivalent: 2 };

export function computeOxides(result) {
  if (!result || result.isRange || result.isMetallic) return null;
  // A hair over the tolerance still counts, so a net charge that reads 0.030
  // isn't thrown out over float error.
  if (Math.abs(result.netCharge) > OXIDE_CHARGE_TOLERANCE + 1e-9) return null;
  if (!result.totalMass) return null;

  // ELEMENTS is overwritten by the ODR element table once it loads, so O's
  // weight is read now rather than when this module is imported.
  const oWeight = ELEMENTS.O.weight;
  const oxides = [];
  const anions = [];
  const byKey = new Map();
  let oxygenCharge = 0;
  for (const a of result.atoms) {
    if (!a.count) continue;
    if (!a.known || !a.weight) return null;
    if (typeof a.valence !== "number" || !Number.isInteger(a.valence) || a.valence === 0) return null;
    if (a.symbol === "O") {
      if (a.valence !== -2) return null;
      oxygenCharge += 2 * a.count;
      continue;
    }
    const key = `${a.symbol}|${a.valence}`;
    let row = byKey.get(key);
    if (!row) {
      if (a.valence > 0) {
        const { metalCount, oxygenCount } = oxideParts(a.valence);
        row = {
          key,
          kind: "oxide",
          symbol: a.symbol,
          valence: a.valence,
          formula: `${a.symbol}${sub(metalCount)}O${sub(oxygenCount)}`,
          metalCount,
          cationWeight: a.weight,
          weight: metalCount * a.weight + oxygenCount * oWeight,
          count: 0,
        };
        oxides.push(row);
      } else {
        row = {
          key,
          kind: "anion",
          symbol: a.symbol,
          valence: a.valence,
          formula: a.symbol,
          metalCount: 1,
          weight: a.weight,
          count: 0,
        };
        anions.push(row);
      }
      byKey.set(key, row);
    }
    row.count += a.count / row.metalCount;
  }
  // Ammonium: the parser writes NH4+ as N^3-^ with four H^+^, which would
  // show up as H2O plus an N anion row and "- O3=N2". It's reported the
  // usual way instead, as the 1+ cation's oxide (NH4)2O: each N3- takes four
  // H, and any H left over stays H2O. N with no H to pair (a nitride) stays
  // an anion. The total and the O used are the same either way.
  const nitrogen = byKey.get("N|-3");
  const hydrogen = byKey.get("H|1");
  if (nitrogen && hydrogen) {
    // hydrogen.count is in H2O, i.e. H atoms / 2.
    const nh4 = Math.min(nitrogen.count, (hydrogen.count * 2) / 4);
    const nh4Weight = nitrogen.weight + 4 * hydrogen.cationWeight;
    const ammonium = {
      key: "NH4|1",
      kind: "oxide",
      symbol: "NH4",
      valence: 1,
      formula: "(NH_4_)_2_O",
      metalCount: 2,
      cationWeight: nh4Weight,
      weight: 2 * nh4Weight + oWeight,
      count: nh4 / 2,
    };
    oxides.splice(oxides.indexOf(hydrogen), 0, ammonium);
    hydrogen.count -= 2 * nh4;
    nitrogen.count -= nh4;
    if (hydrogen.count < 1e-9) oxides.splice(oxides.indexOf(hydrogen), 1);
    if (nitrogen.count < 1e-9) anions.splice(anions.indexOf(nitrogen), 1);
  }
  if (!oxygenCharge || oxides.length === 0) return null;

  // O has to be the major anion: it carries more of the negative charge than
  // any other single anion does.
  for (const x of anions) {
    if (-x.valence * x.count >= oxygenCharge) return null;
  }

  // For every other anion, the O its charge replaces: X(v-) stands in for
  // v/2 O, so F- and Cl- are "O=F2" / "O=Cl2", S2- is "O=S", N3- "O3=N2".
  const equivalents = anions.map((x) => {
    const { metalCount: xCount, oxygenCount } = oxideParts(-x.valence);
    return {
      key: `O=${x.key}`,
      kind: "oxygenEquivalent",
      symbol: x.symbol,
      valence: x.valence,
      formula: `- O${sub(oxygenCount)}=${x.symbol}${sub(xCount)}`,
      weight: oWeight,
      count: -(x.count * -x.valence) / 2,
    };
  });

  const all = [...oxides, ...anions, ...equivalents].map((o) => ({ ...o, totalMass: o.count * o.weight }));
  // Exactly the formula mass when it charge balances; the cations' oxide
  // mass when it's only near balanced.
  const totalMass = all.reduce((s, o) => s + o.totalMass, 0);
  const rows = all.map((o) => ({ ...o, percent: (o.totalMass * 100) / totalMass }));

  // Shown percents are rounded (not truncated) to 3 decimals, which can leave
  // their sum a few thousandths off 100.000. Per Bob Downs, that leftover goes
  // to the oxide of the lightest cation: light atoms have the fewest electrons,
  // so theirs is the least accurately measured value; heavy atoms are the
  // easiest. Worked in integer thousandths so float error can't creep back in.
  const thousandths = rows.map((o) => Math.round(o.percent * 1000));
  const leftover = 100000 - thousandths.reduce((s, n) => s + n, 0);
  let lightest = 0;
  rows.forEach((o, i) => {
    if (o.kind === "oxide" && o.cationWeight < rows[lightest].cationWeight) lightest = i;
  });
  thousandths[lightest] += leftover;
  return {
    rows: rows.map((o, i) => ({ ...o, displayPercent: thousandths[i] / 1000 })),
    totalMass,
  };
}

// Orders oxide rows from several columns the way one table lists them:
// oxides, then the other anions, then their "- O=X" rows.
export function compareOxideRows(a, b) {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
}

// The oxides' summed mass (g/mol): the formula mass when it charge balances.
export const oxideTotalMass = (oxides) => oxides.totalMass;
