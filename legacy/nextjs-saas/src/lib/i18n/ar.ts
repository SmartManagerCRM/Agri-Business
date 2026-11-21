import { T1 } from "./table1";
import { T2 } from "./table2";
export const ar: Record<string, string> = Object.fromEntries([...T1, ...T2].map(([e, , a]) => [e, a]));
