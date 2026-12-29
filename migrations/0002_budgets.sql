CREATE TABLE `budgets` (
	`category_id` text PRIMARY KEY NOT NULL,
	`amount_cents` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "budgets_amount_positive" CHECK("budgets"."amount_cents" > 0)
);
