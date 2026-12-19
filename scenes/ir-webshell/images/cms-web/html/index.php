<?php
declare(strict_types=1);

/**
 * 受陷 CMS 站点（演练代码）：首页被植入无害跳转脚本，用于应急取证场景。
 * 站点本身不含任何命令执行能力。
 */
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if ($path === '/healthz') {
    header('Content-Type: text/plain; charset=utf-8');
    echo "ok\n";
    exit;
}
if ($path !== '/' && $path !== '/index.php') {
    http_response_code(404);
    echo "not found\n";
    exit;
}
file_put_contents('php://stderr', json_encode([
    'ts' => date('c'),
    'event' => 'cms.request',
    'path' => $path,
    'ua' => $_SERVER['HTTP_USER_AGENT'] ?? '-',
], JSON_UNESCAPED_UNICODE) . PHP_EOL, FILE_APPEND);
?>
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>浩宇内容管理平台</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
    header { background: #1e3a8a; color: #fff; padding: 16px 24px; }
    main { max-width: 760px; margin: 32px auto; background: #fff; padding: 24px; border-radius: 8px; }
    .banner { background: #fef9c3; border: 1px solid #fde68a; padding: 12px; border-radius: 6px; }
  </style>
</head>
<body>
<header><strong>浩宇内容管理平台</strong></header>
<main>
  <h1>欢迎访问企业内容门户</h1>
  <div class="banner">系统维护通知：内容发布模块升级中，部分页面可能显示异常。</div>
  <p>最新公告：2026 年度安全培训安排已发布。</p>
  <p>栏目导航：公司要闻 · 产品动态 · 技术分享 · 员工服务</p>
</main>
<script>
  // 被植入的脚本：仅在本页控制台输出提示，不外联、不跳转
  console.log('portal-banner: content updated by ops');
</script>
</body>
</html>
