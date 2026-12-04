import { z } from "zod";

export const ID_PREFIXES = ["exp", "var", "run", "pur", "cmp", "mkt", "chg"] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

export const Id = (prefix: IdPrefix) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]+$`));

export const Timestamp = z.iso.datetime({ offset: true });

export const Currency = z.string().regex(/^[A-Z]{3}$/);
