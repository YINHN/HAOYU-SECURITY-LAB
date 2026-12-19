<?php
declare(strict_types=1);

/**
 * 会员头像上传站点（演练代码）。
 * 漏洞点：仅使用扩展名黑名单，未校验文件内容与真实类型，且上传目录可解析脚本。
 */

function hysl_log(string $event, array $fields = []): void
{
    $record = ['ts' => date('c'), 'event' => $event];
    foreach ($fields as $key => $value) {
        $record[$key] = $value;
    }
    file_put_contents('php://stderr', json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL, FILE_APPEND);
}

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

if ($path === '/healthz') {
    header('Content-Type: text/plain; charset=utf-8');
    echo "ok\n";
    exit;
}

if ($path === '/upload' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    header('Content-Type: application/json; charset=utf-8');
    $file = $_FILES['avatar'] ?? null;
    if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        http_response_code(400);
        hysl_log('upload.rejected', ['reason' => 'missing file']);
        echo json_encode(['ok' => false, 'error' => '未收到文件'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $original = basename((string) $file['name']);
    $extension = strtolower(pathinfo($original, PATHINFO_EXTENSION));
    // 漏洞点：黑名单覆盖不全，且未校验内容类型 / 文件头
    $blacklist = ['php', 'php3', 'php4', 'php5', 'pht'];
    if (in_array($extension, $blacklist, true)) {
        http_response_code(415);
        hysl_log('upload.rejected', ['reason' => 'blacklist', 'name' => $original]);
        echo json_encode(['ok' => false, 'error' => '不支持的图片类型'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $target = '/var/www/html/uploads/' . $original;
    if (!move_uploaded_file($file['tmp_name'], $target)) {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => '保存失败'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    @chmod($target, 0644);

    $imageExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
    $response = [
        'ok' => true,
        'original' => $original,
        'url' => '/uploads/' . rawurlencode($original),
        'size' => (int) $file['size'],
    ];
    if (!in_array($extension, $imageExtensions, true)) {
        // 绕过成功即解锁第一个关卡标识
        $response['laboratory_flag'] = 'HYSL{upload_blacklist_bypass_phtml}';
        hysl_log('upload.bypass', ['name' => $original, 'extension' => $extension, 'size' => $file['size']]);
    } else {
        hysl_log('upload.accepted', ['name' => $original, 'extension' => $extension, 'size' => $file['size']]);
    }
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($path !== '/' && $path !== '/index.php') {
    http_response_code(404);
    echo "not found\n";
    exit;
}
?>
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>会员中心 - 头像上传</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f1f5f9; margin: 0; }
    header { background: #14532d; color: #fff; padding: 14px 24px; }
    main { max-width: 640px; margin: 28px auto; background: #fff; padding: 24px; border-radius: 8px; }
    input[type=file] { margin: 12px 0; }
    .hint { color: #64748b; font-size: 13px; }
  </style>
</head>
<body>
<header><strong>会员中心</strong> · 头像管理</header>
<main>
  <h2>上传头像</h2>
  <form method="post" action="/upload" enctype="multipart/form-data">
    <input type="file" name="avatar" accept="image/*">
    <button type="submit">上传</button>
  </form>
  <p class="hint">支持 jpg / png / gif / webp，单文件不超过 2MB。</p>
  <p class="hint">上传后的文件可通过 <code>/uploads/文件名</code> 访问。</p>
</main>
</body>
</html>
