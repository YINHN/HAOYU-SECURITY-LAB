<?php
declare(strict_types=1);

/**
 * 报销系统数据库配置（演练数据，非真实凭据）。
 * 该文件位于 Web 根目录之外，用于验证命令执行后的权限与配置读取能力。
 */
const DB_HOST = 'report-mysql';
const DB_NAME = 'finance_report';
const DB_USER = 'expense_ro';
const DB_PASS = 'Exp3nse!ReadOnly';
const DB_LAB_FLAG = 'HYSL{expense_db_credential_read}';
