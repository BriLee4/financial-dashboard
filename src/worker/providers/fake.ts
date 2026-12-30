import type { CategoryId } from "../../shared/categories.ts";
import { addDays, addMonths, daysBetween } from "../dates.ts";
import { ProviderError } from "./types.ts";
import type { BankProvider, ProviderAccount, ProviderTransaction } from "./types.ts";

/**
 * A made-up household for the public demo.
 *
 * Every day is simulated in order from a fixed epoch, with randomness seeded by the date. So what
 * happened on a given day never changes, however often or late it's generated, and balances always
 * equal the opening balance plus every transaction since. All names are fictional.
 */
const EPOCH = "2025-11-01";
const MAX_DAYS_PER_PAGE = 150;

const ACCOUNT_KEYS = ["checking", "savings", "copper", "tallgrass", "brokerage"] as const;
type AccountKey = (typeof ACCOUNT_KEYS)[number];
type Balances = Record<AccountKey, number>;

const OPENING: Balances = {
	checking: 440_000,
	savings: 1_860_000,
	copper: -96_000,
	tallgrass: -88_000,
	brokerage: 3_840_000,
};

interface FakeAccount {
	key: AccountKey;
	name: string;
	mask: string;
	type: ProviderAccount["type"];
	subtype: string;
	limitCents?: number;
}

/** A connection's external ID doubles as its "access token": there is nothing to protect. */
export const FAKE_CONNECTIONS: ReadonlyArray<{
	externalId: string;
	institutionName: string;
	accounts: ReadonlyArray<FakeAccount>;
}> = [
	{
		externalId: "demo-larkfield",
		institutionName: "Larkfield Bank",
		accounts: [
			{
				key: "checking",
				name: "Everyday Checking",
				mask: "4417",
				type: "depository",
				subtype: "checking",
			},
			{
				key: "savings",
				name: "Rainy Day Savings",
				mask: "9032",
				type: "depository",
				subtype: "savings",
			},
		],
	},
	{
		externalId: "demo-copperway",
		institutionName: "Copperway Bank",
		accounts: [
			{
				key: "copper",
				name: "Copper Rewards Card",
				mask: "2280",
				type: "credit",
				subtype: "credit card",
				limitCents: 900_000,
			},
		],
	},
	{
		externalId: "demo-tallgrass",
		institutionName: "Tallgrass Card",
		accounts: [
			{
				key: "tallgrass",
				name: "Tallgrass Cash Back",
				mask: "6154",
				type: "credit",
				subtype: "credit card",
				limitCents: 1_200_000,
			},
		],
	},
	{
		externalId: "demo-quillstone",
		institutionName: "Quillstone Invest",
		accounts: [
			{
				key: "brokerage",
				name: "Individual Brokerage",
				mask: "7709",
				type: "investment",
				subtype: "brokerage",
			},
		],
	},
];

const accountExternalId = (key: AccountKey) => `demo-${key}`;

interface Entry {
	account: AccountKey;
	amountCents: number;
	merchant: string;
	categoryId: CategoryId;
	/** Purchases show as pending for their first two days; everything else posts at once. */
	purchase: boolean;
}
interface Day {
	date: string;
	entries: Array<Entry>;
	/** At the end of the day. */
	balances: Balances;
}

/** mulberry32: small, fast and repeatable. Never use it for anything secret. */
function seededRandom(seed: string): () => number {
	let state = 0;
	for (const char of seed) {
		state = Math.imul(state ^ char.charCodeAt(0), 0x9e_37_79_b1);
	}
	return () => {
		state = (state + 0x6d_2b_79_f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

const GROCERS = ["Marrowood Market", "Greenbarrow Grocer", "Pennywhistle Foods"];
const RESTAURANTS = ["Saffron & Rye", "Noodle Harbor", "Tin Lantern Taproom", "Corner Fig Cafe"];
const SHOPS = ["Fernhill Outfitters", "Oddment & Co", "Boxwood Home", "Papermoth Books"];

/** Billed monthly to a card. Each price rises once a year, so one has always risen recently. */
const SUBSCRIPTIONS = [
	{ day: 4, merchant: "Flickerbox", cents: 1599, rise: 200, month: 11, category: "entertainment" },
	{ day: 9, merchant: "Tunewell", cents: 1099, rise: 100, month: 3, category: "entertainment" },
	{ day: 14, merchant: "Cloudnook Storage", cents: 299, rise: 50, month: 7, category: "services" },
	{ day: 22, merchant: "The Daily Larch", cents: 800, rise: 100, month: 9, category: "services" },
	{ day: 2, merchant: "Ironwren Fitness", cents: 3900, rise: 300, month: 1, category: "health" },
] as const;

/** 0 is Sunday. The epoch was a Saturday. */
const weekdayOf = (dayNumber: number) => (dayNumber + 6) % 7;

/** What happened on a day, given the balances the day before and what the cards billed last month. */
function entriesFor(
	date: string,
	dayNumber: number,
	balances: Balances,
	statements: Pick<Balances, "copper" | "tallgrass">,
): Array<Entry> {
	const random = seededRandom(date);
	const between = (min: number, max: number) => Math.round(min + random() * (max - min));
	const pick = (names: ReadonlyArray<string>) =>
		names[Math.floor(random() * names.length)] ?? "Unknown";

	const year = Number(date.slice(0, 4));
	const month = Number(date.slice(5, 7));
	const day = Number(date.slice(8));
	const weekday = weekdayOf(dayNumber);
	const years = year - 2025;

	const entries: Array<Entry> = [];
	const add = (
		account: AccountKey,
		merchant: string,
		categoryId: CategoryId,
		amountCents: number,
		purchase = false,
	) => entries.push({ account, merchant, categoryId, amountCents, purchase });
	const buy = (
		account: AccountKey,
		merchant: string,
		categoryId: CategoryId,
		min: number,
		max = min,
	) => add(account, merchant, categoryId, -between(min, max), true);

	// Income: $95k a year, after tax, insurance and retirement contributions. Every other Friday.
	if (dayNumber % 14 === 6) {
		add("checking", "Brambleworks Payroll", "income", 279_000 + years * 6000);
	}
	if (day === 1) {
		add("savings", "Interest Earned", "interest", Math.round((balances.savings * 0.036) / 12));
	}

	// Bills. Electricity peaks in summer, gas in winter.
	const summer = Math.max(0, 1 - Math.abs(month - 7.5) / 3);
	const winter = Math.max(0, 1 - Math.min(Math.abs(month - 1), 13 - month) / 3.5);
	if (day === 1) {
		const rent = 165_000 + (years - (month < 8 ? 1 : 0)) * 4500;
		add("checking", "Alder Row Apartments", "housing", -rent);
	}
	if (day === 6) {
		add("checking", "Pingwell Mobile", "utilities", -4500);
	}
	if (day === 11) {
		add("checking", "Skylark Fiber", "utilities", -6500);
	}
	if (day === 13) {
		const usage = 5800 + 8500 * summer;
		add("checking", "Brightmoor Electric", "utilities", -between(usage, usage * 1.15));
	}
	if (day === 17) {
		const usage = 2200 + 8800 * winter;
		add("checking", "Valebrook Gas", "utilities", -between(usage, usage * 1.15));
	}
	if (day === 19) {
		add("tallgrass", "Umberline Insurance", "services", -12_850);
	}
	for (const sub of SUBSCRIPTIONS) {
		const rises = years + (month >= sub.month ? 1 : 0);
		if (day === sub.day) {
			add("copper", sub.merchant, sub.category, -(sub.cents + sub.rise * rises));
		}
	}

	// Everyday spending.
	if (weekday === 0 || (weekday === 3 && random() < 0.7)) {
		buy("tallgrass", pick(GROCERS), "groceries", 3800, 9600);
	}
	if (random() < (weekday >= 5 ? 0.75 : 0.3)) {
		buy("copper", pick(RESTAURANTS), "dining", 1400, 5800);
	}
	if (weekday === 6) {
		buy("tallgrass", "Copse & Lane Fuel", "transport", 3100, 4900);
	}
	if (random() < 0.1) {
		buy("copper", "Hopalong Rides", "transport", 900, 2600);
	}
	if (random() < (month === 12 && day < 24 ? 0.3 : 0.08)) {
		buy("copper", pick(SHOPS), "shopping", 1800, 12_000);
	}
	if (weekday === 6 && random() < 0.35) {
		buy("copper", "Moonrise Picturehouse", "entertainment", 1600, 4200);
	}
	if (random() < 0.04) {
		buy("checking", "Willowbend Pharmacy", "health", 900, 4500);
	}
	if (day === 24 && month % 6 === 2) {
		buy("tallgrass", "Cedarpath Dental", "health", 8500);
	}

	// A jacket that didn't fit, and its refund, every few months.
	const jacketCents = 6140 + month * 250;
	if (month % 3 === 2 && day === 8) {
		buy("copper", "Fernhill Outfitters", "shopping", jacketCents);
	}
	if (month % 3 === 2 && day === 16) {
		add("copper", "Fernhill Outfitters", "shopping", jacketCents);
	}

	// A trip in May and another in October.
	const trip = month === 5 || month === 10;
	if ((month === 4 || month === 9) && day === 12) {
		buy("tallgrass", "Skerry Air", "travel", 31_000, 46_000);
	}
	if (trip && day >= 9 && day <= 12) {
		buy("copper", pick(["Gull & Anchor", "Little Ember Grill"]), "dining", 2800, 7200);
	}
	if (trip && day === 13) {
		buy("tallgrass", "Lanternquay Hotel", "travel", 58_000, 74_000);
	}

	// Every day has at least a coffee, so the demo always has something pending.
	if (random() < 0.3 || !entries.some((entry) => entry.purchase)) {
		buy("copper", "Tidepool Coffee", "dining", 425, 975);
	}

	// Money moved between accounts. Card payments show on both sides.
	if (day === 5) {
		add("checking", "Transfer to Quillstone Invest", "transfer", -50_000);
	}
	if (day === 20) {
		for (const [card, name] of [
			["copper", "Copper Rewards Card"],
			["tallgrass", "Tallgrass Cash Back"],
		] as const) {
			const due = -Math.max(statements[card], balances[card]);
			if (due > 0) {
				add("checking", `Payment to ${name}`, "transfer", -due);
				add(card, "Payment Received", "transfer", due);
			}
		}
	}
	if (day === 28) {
		// $500, plus whatever has built up in checking beyond a comfortable cushion.
		const extra = Math.max(0, Math.floor((balances.checking - 650_000) / 5000) * 5000);
		add("checking", "Transfer to Savings", "transfer", -(50_000 + extra));
		add("savings", "Transfer from Checking", "transfer", 50_000 + extra);
	}
	return entries;
}

/** The brokerage moves with a made-up market on weekdays; its trades aren't bank transactions. */
function marketChange(date: string, dayNumber: number, balance: number): number {
	const weekday = weekdayOf(dayNumber);
	if (weekday === 0 || weekday === 6) {
		return 0;
	}
	const random = seededRandom(`market ${date}`);
	const noise = random() + random() + random() - 1.5;
	return Math.round(balance * (0.0004 + noise * 0.012));
}

function simulate(through: string): Array<Day> {
	const days: Array<Day> = [];
	const balances = { ...OPENING };
	let statements = { ...OPENING };
	for (let date = EPOCH; date <= through; date = addDays(date, 1)) {
		if (date.endsWith("-01")) {
			statements = { ...balances };
		}
		const dayNumber = days.length;
		const entries = entriesFor(date, dayNumber, balances, statements);
		for (const entry of entries) {
			balances[entry.account] += entry.amountCents;
		}
		balances.brokerage += marketChange(date, dayNumber, balances.brokerage);
		if (date.endsWith("-05")) {
			balances.brokerage += 50_000;
		}
		days.push({ date, entries, balances: { ...balances } });
	}
	return days;
}

/** The last simulation, because syncing the demo asks for the same one once per connection. */
let cached: { through: string; days: Array<Day> } | null = null;

/** Index 0 is the epoch. */
function daysThrough(today: string): Array<Day> {
	if (cached?.through !== today) {
		cached = { through: today, days: simulate(today) };
	}
	return cached.days;
}

/** Thirteen months back, from the first of the month so that every month but this one is complete. */
export function demoHistoryStart(today: string): string {
	const start = `${addMonths(today.slice(0, 7), -13)}-01`;
	return start < EPOCH ? EPOCH : start;
}

/** End-of-day balances for each day from `from` to `today`, to backfill net worth history. */
export function demoBalanceHistory(from: string, today: string) {
	return daysThrough(today)
		.filter((day) => day.date >= from)
		.flatMap(({ date, balances }) =>
			ACCOUNT_KEYS.map((key) => ({
				accountExternalId: accountExternalId(key),
				date,
				balanceCents: balances[key],
			})),
		);
}

function connectionFor(accessToken: string) {
	const connection = FAKE_CONNECTIONS.find(({ externalId }) => externalId === accessToken);
	if (!connection) {
		throw new ProviderError("fatal", "Unknown demo connection.");
	}
	return connection;
}

export function createFakeProvider(today: string): BankProvider {
	const pendingSince = addDays(today, -1);
	const isPending = (entry: Entry, date: string) => entry.purchase && date >= pendingSince;

	return {
		id: "fake",

		async getAccounts(accessToken) {
			const balances = daysThrough(today).at(-1)?.balances ?? OPENING;
			const { accounts } = connectionFor(accessToken);
			return {
				accounts: accounts.map(({ key, limitCents, ...account }) => ({
					externalId: accountExternalId(key),
					name: account.name,
					mask: account.mask,
					type: account.type,
					subtype: account.subtype,
					currency: "USD",
					balanceCents: balances[key],
					availableCents: account.type === "investment" ? null : balances[key] + (limitCents ?? 0),
				})),
				hasTransactions: accounts.some(({ type }) => type !== "investment"),
			};
		},

		/** The cursor is the last date already delivered. */
		async syncTransactions(accessToken, cursor) {
			const keys = new Set(connectionFor(accessToken).accounts.map(({ key }) => key));
			const start = cursor ? addDays(cursor, 1) : demoHistoryStart(today);
			const pageEnd = addDays(start, MAX_DAYS_PER_PAGE - 1);
			const end = pageEnd < today ? pageEnd : today;
			if (start > today) {
				return {
					added: [],
					modified: [],
					removedExternalIds: [],
					nextCursor: cursor,
					hasMore: false,
					historyPending: false,
				};
			}

			const added: Array<ProviderTransaction> = [];
			const removedExternalIds: Array<string> = [];
			// Go back over the two days that may have been delivered as pending.
			const first = cursor ? addDays(cursor, -1) : start;
			const offset = Math.max(0, daysBetween(EPOCH, first));
			for (const { date, entries } of daysThrough(today).slice(offset)) {
				if (date > end) {
					break;
				}
				for (const [index, entry] of entries.entries()) {
					const pending = isPending(entry, date);
					const alreadyDelivered = date < start;
					if (!keys.has(entry.account) || (alreadyDelivered && (pending || !entry.purchase))) {
						continue;
					}
					const postedId = `demo-${date}-${index}`;
					const pendingId = `${postedId}-pending`;
					if (alreadyDelivered) {
						removedExternalIds.push(pendingId);
					}
					added.push({
						externalId: pending ? pendingId : postedId,
						accountExternalId: accountExternalId(entry.account),
						date,
						amountCents: entry.amountCents,
						currency: "USD",
						merchant: entry.merchant,
						description: entry.merchant.toUpperCase(),
						pending,
						categoryId: entry.categoryId,
						replacesExternalId: alreadyDelivered ? pendingId : null,
					});
				}
			}
			return {
				added,
				modified: [],
				removedExternalIds,
				nextCursor: end,
				hasMore: end < today,
				historyPending: false,
			};
		},

		async createLinkToken() {
			throw new ProviderError("fatal", "The demo can't connect real accounts.");
		},
		async exchangePublicToken() {
			throw new ProviderError("fatal", "The demo can't connect real accounts.");
		},
		async removeConnection() {
			// Nothing to revoke.
		},
	};
}
