ALTER TABLE `purchase_request_items` ADD `reference_link` varchar(1000);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `stored_files` (
	`id` int AUTO_INCREMENT NOT NULL,
	`file_name` varchar(255) NOT NULL,
	`mime_type` varchar(100) NOT NULL,
	`size` int NOT NULL,
	`data` longblob NOT NULL,
	`uploaded_by` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stored_files_id` PRIMARY KEY(`id`)
);
