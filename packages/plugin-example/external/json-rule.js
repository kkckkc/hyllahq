// The guest side of a rule as a bundle a workspace uploads and runs in the sandbox. A rule runs
// inside the write that changed one of its inputs, so it is a pure function of `values`: it gets
// no requests, no clock and no randomness, and must answer in a few milliseconds. Return
// `{ value }` for the target, or `{}` for none. A rule that fails or is too slow leaves the value as it
// was and the write goes on; the failure is shown on the record.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "weights",
//   "label": "Weight rules",
//   "version": "1.0.0",
//   "directions": ["rule"],
//   "rules": [
//     {
//       "code": "total_weight",
//       "label": "Total weight",
//       "inputs": ["net_weight", "packaging_weight"],
//       "target": "total_weight"
//     }
//   ],
//   "allowed_hosts": []
// }
const rules = {
  total_weight: values => {
    const net = values.net_weight;
    const packaging = values.packaging_weight;
    if (typeof net !== 'number' || typeof packaging !== 'number') return {};
    return { value: Number((net + packaging).toFixed(3)) };
  }
};

globalThis.derive = async ({ rule, values }) => {
  const fn = rules[rule];
  if (!fn) throw new Error(`Unknown rule ${rule}`);
  return fn(values);
};
