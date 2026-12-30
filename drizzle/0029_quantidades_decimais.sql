ALTER TABLE `products` MODIFY COLUMN `current_quantity` decimal(14,4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `min_stock` decimal(14,4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `max_stock` decimal(14,4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `stock_movements` MODIFY COLUMN `quantity` decimal(14,4) NOT NULL;
--> statement-breakpoint
ALTER TABLE `purchase_order_items` MODIFY COLUMN `quantity` decimal(14,4) NOT NULL;
--> statement-breakpoint
ALTER TABLE `purchase_request_items` MODIFY COLUMN `quantity` decimal(14,4) NOT NULL;
--> statement-breakpoint
ALTER TABLE `exit_request_items` MODIFY COLUMN `quantity_requested` decimal(14,4) NOT NULL;
--> statement-breakpoint
ALTER TABLE `exit_request_items` MODIFY COLUMN `quantity_delivered` decimal(14,4) NOT NULL DEFAULT 0;
