// Deliberately broken: each flagged symbol is a hallucination an LLM might emit.
// Expectations are asserted in test/resolver.test.js. These MUST be `missing`.

import _ from "lodash";
import { useState } from "react";
import * as React from "react";

// 1. partial / expanded-name hallucination → suggest useSyncExternalStore
const s = React.useSyncStore(() => () => {}, () => 1, () => 1);

// 2. reordered-token hallucination → suggest cloneDeep
const d = _.deepClone({ x: 1 });

// 3. pure invention (no real export) → no/low-confidence suggestion
const z = _.groupByKey([1, 2, 3], "id");

// real symbol, present so the file isn't all-bad
const ok = useState(0);

export { s, d, z, ok };
