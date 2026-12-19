<?php
declare(strict_types=1);

/**
 * 商品站点（演练代码）。
 * 漏洞点：分类筛选参数直接拼接进 SQL，未使用参数化查询。
 */

function hysl_log(string $event, array $fields = []): void
{
    $record = ['ts' => date('c'), 'event' => $event, 'uri' => $_SERVER['REQUEST_URI'] ?? ''];
    foreach ($fields as $key => $value) {
        $record[$key] = $value;
    }
    file_put_contents('php://stderr', json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL, FILE_APPEND);
}

function db_peer(): string
{
    $instance = getenv('HYSL_INSTANCE_ID') ?: '';
    return $instance === '' ? 'shop-db' : 'hysl-' . substr($instance, 0, 8) . '-shop-db';
}

const DB_NAME = 'shop';
const DB_USER = 'shop_web';
const DB_PASS = 'Sh0p!Web2026';

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

if ($path === '/healthz') {
    header('Content-Type: text/plain; charset=utf-8');
    hysl_log('health.check', ['status' => 200]);
    echo "ok\n";
    exit;
}

$category = $_GET['category'] ?? 'digital';
$rows = [];
$error = null;
$elapsed = 0.0;

if ($path === '/' || $path === '/search') {
    $started = microtime(true);
    mysqli_report(MYSQLI_REPORT_OFF);
    $conn = @new mysqli(db_peer(), DB_USER, DB_PASS, DB_NAME, 3306);
    if ($conn->connect_errno) {
        $error = 'database unavailable: ' . $conn->connect_error;
    } else {
        // 漏洞点：字符串拼接
        $sql = "SELECT id, name, price FROM products WHERE category = '$category' AND status = 1 LIMIT 20";
        hysl_log('shop.query', ['sql' => $sql, 'category' => $category]);
        $result = $conn->query($sql);
        if ($result === false) {
            $error = 'query failed: ' . $conn->error;
        } else {
            while ($row = $result->fetch_assoc()) {
                $rows[] = $row;
            }
            $result->free();
        }
        $conn->close();
    }
    $elapsed = round((microtime(true) - $started) * 1000, 2);
    hysl_log('shop.search', ['category' => $category, 'rows' => count($rows), 'elapsed_ms' => $elapsed, 'error' => $error]);
} else {
    http_response_code(404);
    echo "not found\n";
    exit;
}
?>
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>云集商城 - 商品检索</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; background: #f7f8fa; color: #1f2937; }
    header { background: #7c2d12; color: #fff; padding: 14px 24px; }
    main { max-width: 860px; margin: 28px auto; background: #fff; padding: 24px; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    th, td { border-bottom: 1px solid #e5e7eb; padding: 8px; text-align: left; }
    .error { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 10px; border-radius: 6px; }
    .meta { color: #6b7280; font-size: 12px; }
  </style>
</head>
<body>
<header><strong>云集商城</strong> · 商品检索</header>
<main>
  <form method="get" action="/">
    <label>分类：
      <select name="category">
        <?php foreach (['digital', 'home', 'outdoor', 'office'] as $option): ?>
          <option value="<?= htmlspecialchars($option, ENT_QUOTES) ?>" <?= $option === $category ? 'selected' : '' ?>><?= $option ?></option>
        <?php endforeach; ?>
      </select>
    </label>
    <button type="submit">检索</button>
  </form>

  <?php if ($error !== null): ?>
    <p class="error"><?= htmlspecialchars($error, ENT_QUOTES) ?></p>
  <?php endif; ?>

  <table>
    <tr><th>编号</th><th>商品</th><th>价格</th></tr>
    <?php foreach ($rows as $row): ?>
      <tr>
        <td><?= htmlspecialchars((string) $row['id'], ENT_QUOTES) ?></td>
        <td><?= htmlspecialchars((string) $row['name'], ENT_QUOTES) ?></td>
        <td><?= htmlspecialchars((string) $row['price'], ENT_QUOTES) ?></td>
      </tr>
    <?php endforeach; ?>
  </table>
  <p class="meta">查询耗时 <?= $elapsed ?> ms</p>
</main>
</body>
</html>
