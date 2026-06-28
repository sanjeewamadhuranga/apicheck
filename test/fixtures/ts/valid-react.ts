// Valid React fixture. @types/react is also a CommonJS `export =` module, so
// this is a second guard for the export= resolution path. Zero missing expected.

import * as React from "react";
import { useState, useEffect, useRef, useSyncExternalStore } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  const ref = useRef(null);
  useEffect(() => {}, []);
  const snap = useSyncExternalStore(
    () => () => {},
    () => count,
    () => count
  );
  const memo = React.useMemo(() => count * 2, [count]);
  return { count, setCount, ref, snap, memo };
}
