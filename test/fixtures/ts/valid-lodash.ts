// FALSE-POSITIVE GUARD FIXTURE — every symbol here is a real lodash export.
// This file must produce ZERO `missing` findings. It is sacred (see SPEC.md):
// any missing finding here is a release blocker. It exercises the CommonJS
// `export =` resolution path that naive resolvers get catastrophically wrong.

import _ from "lodash";
import * as lodash from "lodash";
import { chunk, groupBy, debounce, cloneDeep } from "lodash";

// default-import member access
const a = _.map([1, 2, 3], (n) => n * 2);
const b = _.filter([1, 2, 3], (n) => n > 1);
const c = _.chunk([1, 2, 3, 4], 2);
const d = _.uniq([1, 1, 2]);
const e = _.keyBy([{ id: 1 }], "id");

// namespace-import member access
const f = lodash.flatten([[1], [2]]);
const g = lodash.merge({}, { x: 1 });

// named imports
const h = chunk([1, 2, 3], 2);
const i = groupBy([1, 2, 3], String);
const j = debounce(() => {}, 100);
const k = cloneDeep({ x: 1 });

export { a, b, c, d, e, f, g, h, i, j, k };
