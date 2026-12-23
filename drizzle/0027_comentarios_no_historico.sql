INSERT INTO `purchase_request_history` (`request_id`, `old_status`, `new_status`, `changed_by`, `changed_at`, `observation`)
SELECT c.`request_id`, r.`status`, r.`status`, c.`user_id`, c.`createdAt`, CONCAT('Comentário: ', c.`message`)
FROM `purchase_request_comments` c
JOIN `purchase_requests` r ON r.`id` = c.`request_id`
WHERE NOT EXISTS (
  SELECT 1 FROM `purchase_request_history` h
  WHERE h.`request_id` = c.`request_id` AND h.`changed_by` = c.`user_id` AND h.`changed_at` = c.`createdAt`
    AND h.`observation` = CONCAT('Comentário: ', c.`message`)
);
