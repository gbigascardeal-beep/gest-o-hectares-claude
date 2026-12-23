ALTER TABLE `purchase_requests` MODIFY COLUMN `status` enum('mercado_livre','em_negociacao','aguardando_entrega','aguardando_aprovacao','finalizado','aguardando_detalhes','solicitada','em_cotacao','entregue','nao_autorizada','cancelada') NOT NULL DEFAULT 'solicitada';--> statement-breakpoint
UPDATE `purchase_requests` SET `status` = 'solicitada' WHERE `status` = 'mercado_livre';--> statement-breakpoint
UPDATE `purchase_requests` SET `status` = 'em_cotacao' WHERE `status` = 'em_negociacao';--> statement-breakpoint
UPDATE `purchase_requests` SET `status` = 'entregue' WHERE `status` = 'finalizado';--> statement-breakpoint
ALTER TABLE `purchase_requests` MODIFY COLUMN `status` enum('solicitada','em_cotacao','aguardando_aprovacao','aguardando_entrega','entregue','aguardando_detalhes','nao_autorizada','cancelada') NOT NULL DEFAULT 'solicitada';--> statement-breakpoint
UPDATE `purchase_request_history` SET `old_status` = 'solicitada' WHERE `old_status` = 'mercado_livre';--> statement-breakpoint
UPDATE `purchase_request_history` SET `new_status` = 'solicitada' WHERE `new_status` = 'mercado_livre';--> statement-breakpoint
UPDATE `purchase_request_history` SET `old_status` = 'em_cotacao' WHERE `old_status` = 'em_negociacao';--> statement-breakpoint
UPDATE `purchase_request_history` SET `new_status` = 'em_cotacao' WHERE `new_status` = 'em_negociacao';--> statement-breakpoint
UPDATE `purchase_request_history` SET `old_status` = 'entregue' WHERE `old_status` = 'finalizado';--> statement-breakpoint
UPDATE `purchase_request_history` SET `new_status` = 'entregue' WHERE `new_status` = 'finalizado';--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `purchase_request_id` int;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `expected_delivery_date` varchar(10);
