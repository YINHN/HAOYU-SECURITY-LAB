<?php
declare(strict_types=1);

require dirname(__DIR__) . '/config/database.php';
require dirname(__DIR__) . '/lib/classes.php';

/**
 * 极简报销系统（演练代码）。
 * 漏洞点：偏好设置 Cookie 直接反序列化，未签名、未做类型白名单。
 */

function hysl_log(string $event, array $fields = []): void
{
    $record = ['ts' => date('c'), 'event' => $event, 'uri' => $_SERVER['REQUEST_URI'] ?? ''];
    foreach ($fields as $key => $value) {
        $record[$key] = $value;
    }
    file_put_contents(
        'php://stderr',
        json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL,
        FILE_APPEND
    );
}

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

if ($path === '/healthz') {
    header('Content-Type: text/plain; charset=utf-8');
    hysl_log('health.check', ['status' => 200]);
    echo "ok\n";
    exit;
}

if ($path !== '/' && $path !== '/index.php') {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo "not found\n";
    exit;
}

$prefs = null;
if (isset($_COOKIE['notice_pref'])) {
    $encoded = (string) $_COOKIE['notice_pref'];
    $raw = base64_decode($encoded, true);
    if ($raw === false) {
        http_response_code(400);
        header('Content-Type: text/plain; charset=utf-8');
        echo "invalid notice_pref encoding\n";
        exit;
    }
    hysl_log('prefs.deserialize', ['bytes' => strlen($raw)]);
    // 漏洞点：Cookie 内容直接进入 unserialize
    $candidate = @unserialize($raw);
    if ($candidate instanceof Prefs) {
        $prefs = $candidate;
    } elseif (is_object($candidate)) {
        hysl_log('prefs.unexpected_type', ['class' => get_class($candidate)]);
        $candidate = null;
    }
} else {
    $defaults = new Prefs();
    setcookie('notice_pref', base64_encode(serialize($defaults)), [
        'path' => '/',
        'httponly' => false,
        'samesite' => 'Lax',
    ]);
    $prefs = $defaults;
}

$employee = $_GET['employee'] ?? 'zhang.wei';
$theme = $prefs instanceof Prefs ? htmlspecialchars($prefs->label(), ENT_QUOTES) : '默认';
?>
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>费用报销系统</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f5f6fa; color: #202636; margin: 0; }
    header { background: #1f3a5f; color: #fff; padding: 16px 24px; }
    main { max-width: 720px; margin: 32px auto; background: #fff; padding: 24px; border-radius: 8px; }
    .hint { color: #6b7280; font-size: 13px; }
  </style>
</head>
<body>
<header><h1>费用报销系统</h1></header>
<main>
  <p>当前报销人：<strong><?= htmlspecialchars($employee, ENT_QUOTES) ?></strong></p>
  <p>界面偏好：<strong><?= $theme ?></strong></p>
  <p class="hint">提示：偏好保存在 notice_pref Cookie 中，切换主题后刷新即可生效。</p>
  <form method="get" action="/">
    <input type="hidden" name="employee" value="<?= htmlspecialchars($employee, ENT_QUOTES) ?>">
    <button type="submit">刷新工作台</button>
  </form>
</main>
</body>
</html>
