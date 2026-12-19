<?php
declare(strict_types=1);

/**
 * 报销系统视图与偏好对象（演练代码，故意保留反序列化入口）。
 */

final class Prefs
{
    public string $theme = 'light';
    public ?object $notice = null;

    public function label(): string
    {
        return $this->theme === 'dark' ? '深色' : '浅色';
    }
}

/**
 * 导出任务：对象销毁时触发导出动作。
 * 仅当 runner 为 CommandRunner 时才会执行，属场景内的预期利用链。
 */
final class ReportExporter
{
    public string $cmd = 'id';
    public ?object $runner = null;

    public function __destruct()
    {
        if ($this->runner instanceof CommandRunner) {
            $this->runner->run($this->cmd);
        }
    }
}

/**
 * 命令执行器：演练容器内置 HYSL_LAB=1 时启用，限制 3 秒超时。
 */
final class CommandRunner
{
    public string $log = '/tmp/hysl-report-export.log';

    public function run(string $cmd): void
    {
        if (getenv('HYSL_LAB') !== '1') {
            return;
        }
        $output = shell_exec('timeout 3 sh -c ' . escapeshellarg($cmd) . ' 2>&1');
        @file_put_contents($this->log, (string) $output, FILE_APPEND);
        echo '<pre class="export-output">' . htmlspecialchars((string) $output, ENT_QUOTES) . '</pre>';
    }
}
