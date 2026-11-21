import { T1 } from "./table1";
import { T2 } from "./table2";
export const fr: Record<string, string> = Object.fromEntries([...T1, ...T2].map(([e, f]) => [e, f]));
