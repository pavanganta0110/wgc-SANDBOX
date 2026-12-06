/**
 * Password sign-in limits for the organization login.
 *
 * A whole office or church shares one network address, so the per-address request limit has to be high. Password
 * guessing is held back by counting WRONG passwords instead:
 *  - per account from one address, and per account from anywhere (guessing one account from many addresses)
 *  - per address across all accounts (trying one password on many accounts)
 *
 * In memory, so each server instance counts on its own, like the other limiters here.
 */
const MINUTE = 60_000;

export const REQUESTS_PER_ADDRESS = 300; // per minute
export const WRONG_PER_ACCOUNT_AND_ADDRESS = 8; // per 15 minutes
export const WRONG_PER_ACCOUNT = 30; // per 15 minutes
export const WRONG_PER_ADDRESS = 40; // per 10 minutes

const ACCOUNT_WINDOW = 15 * MINUTE;
const ADDRESS_WRONG_WINDOW = 10 * MINUTE;
const MAX_KEYS = 50_000;

const hits = new Map<string, number[]>();

function recent(key: string, windowMs: number, now: number): number[] {
  const list = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  if (list.length) hits.set(key, list);
  else hits.delete(key);
  return list;
}

function add(key: string, list: number[], now: number) {
  hits.set(key, [...list, now]);
  // Keeps memory bounded when someone sends endless made-up emails: the oldest keys go first.
  if (hits.size > MAX_KEYS) hits.delete(hits.keys().next().value as string);
}

function removeOne(key: string, time: number) {
  const list = hits.get(key);
  const at = list?.indexOf(time) ?? -1;
  if (list && at >= 0) list.splice(at, 1);
}

export type LoginAttempt =
  | { allowed: false }
  | {
      allowed: true;
      /** The password was wrong or the account does not exist. */
      wrong: () => void;
      /** The password was right. */
      right: () => void;
      /** Something failed on our side, so the attempt proves nothing. */
      release: () => void;
    };

/**
 * Call before checking the password. The attempt counts against the account straight away, so guesses sent all at
 * once cannot slip past the limit; a right password takes it back.
 */
export function startLoginAttempt(address: string, email: string, now = Date.now()): LoginAttempt {
  const account = email.trim().toLowerCase();
  const requestKey = `req:${address}`;
  const pairKey = `pair:${account}|${address}`;
  const accountKey = `acct:${account}`;
  const addressKey = `wrong:${address}`;

  const requests = recent(requestKey, MINUTE, now);
  if (requests.length >= REQUESTS_PER_ADDRESS) return { allowed: false };
  add(requestKey, requests, now);

  const pair = recent(pairKey, ACCOUNT_WINDOW, now);
  const total = recent(accountKey, ACCOUNT_WINDOW, now);
  const spray = recent(addressKey, ADDRESS_WRONG_WINDOW, now);
  if (pair.length >= WRONG_PER_ACCOUNT_AND_ADDRESS || total.length >= WRONG_PER_ACCOUNT || spray.length >= WRONG_PER_ADDRESS) {
    return { allowed: false };
  }
  add(pairKey, pair, now);
  add(accountKey, total, now);

  const release = () => {
    removeOne(pairKey, now);
    removeOne(accountKey, now);
  };
  return {
    allowed: true,
    wrong: () => add(addressKey, recent(addressKey, ADDRESS_WRONG_WINDOW, now), now),
    right: () => {
      removeOne(accountKey, now);
      hits.delete(pairKey); // the owner got in: earlier typos from here no longer count
    },
    release,
  };
}

export function resetLoginThrottle() {
  hits.clear();
}
