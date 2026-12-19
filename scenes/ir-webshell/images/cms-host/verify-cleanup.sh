#!/bin/sh
# 应急复测脚本（演练）：校验清除与加固是否完成，通过后输出关卡标识。
set -eu

home="${HOME:-/home/hysl}"
report="${home}/cleanup-report.txt"
suspicious="/srv/www/assets/.cache/up.php"
htaccess="/srv/www/uploads/.htaccess"

fail() {
  echo "复核未通过：$1"
  exit 1
}

[ ! -f "${suspicious}" ] || fail "可疑脚本仍存在：${suspicious}"
[ -f "${htaccess}" ] || fail "缺少上传目录防护：${htaccess}"
grep -Eq 'Require all denied|php_flag engine off' "${htaccess}" || fail "上传目录防护规则不完整"
[ -f "${report}" ] || fail "缺少处置报告：${report}"
grep -q 'sha256:' "${report}" || fail "处置报告缺少样本哈希"

echo "复核通过：样本已清除、上传目录已收紧、处置报告完整"
echo "关卡标识：HYSL{webshell_cleanup_verified}"
