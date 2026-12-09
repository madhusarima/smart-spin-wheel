<?php
http_response_code(403);
header('Content-Type: text/plain');
echo 'Forbidden';
exit;
