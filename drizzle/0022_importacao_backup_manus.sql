ALTER TABLE `purchase_orders` ADD `emission_date` varchar(10);--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `payment_method_detail` varchar(255);--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `payment_due_date` varchar(10);--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `installment_interval` int;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `first_installment_date` varchar(10);--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `first_installment_term` int;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `internal_observations` longtext;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `audit_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int,
	`action` varchar(255) NOT NULL,
	`success` boolean NOT NULL DEFAULT true,
	`input_keys` text,
	`error_code` varchar(100),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `data_imports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`source_hash` varchar(64) NOT NULL,
	`source` varchar(50) NOT NULL,
	`generated_at` varchar(40),
	`imported_by` int,
	`summary` longtext,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `data_imports_id` PRIMARY KEY(`id`),
	CONSTRAINT `data_imports_source_hash_unique` UNIQUE(`source_hash`)
);
