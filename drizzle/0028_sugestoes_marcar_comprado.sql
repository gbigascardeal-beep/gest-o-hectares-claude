CREATE TABLE IF NOT EXISTS `purchase_suggestion_marks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`product_id` int NOT NULL,
	`note` varchar(255),
	`marked_by` int NOT NULL,
	`marked_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `purchase_suggestion_marks_id` PRIMARY KEY(`id`),
	CONSTRAINT `purchase_suggestion_marks_product_id_unique` UNIQUE(`product_id`)
);
