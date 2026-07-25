(function initAgencyOSSystemSequence(global) {
  'use strict';

  const bootLines = [
    { text: 'TRIANGLE AGENCY SECURE BOOT v9.7.3', status: 'SYS' },
    { text: '执行环境校验：本地工作台 / 管理后台 / 职业生涯', status: 'PASS' },
    { text: '加载异常员工桌面协议', status: 'OK' },
    { text: '扫描分部身份缓存', status: 'OK' },
    { text: '同步机构档案索引', status: 'OK' },
    { text: '写入认知滤网预热序列', status: 'OK' },
    { text: '检测桌面外壳组件', status: 'OK' },
    { text: '挂载紧急处理队列', status: 'OK' },
    { text: '校验三角机构内网凭据通道', status: 'READY' }
  ];

  const welcomeHeadLines = [
    user => `> VERIFY_IDENTITY ${user?.username || 'UNKNOWN'} ... PASS`,
    () => '> LOAD_CLEARANCE_PROFILE ... PASS',
    () => '> 认知滤网启动完成，当前状态:在线',
    () => '> SCAN_LOCAL_REALITY_ANCHORS ... STABLE'
  ];

  const welcomeErrorLines = [
    '> 异常体隔离防火墙启动中……当前状态:错误……',
    '> 警告!防火墙启动失败，正在执行后备方■'
  ];

  const welcomeTailLines = [
    '> fallback_daemon.attach("/silent/blue-square")',
    '> anomaly_packet_filter --route=blackbox --retry=3',
    '> rewrite visible_status --value NORMAL',
    '> quarantine_channel[delta].noise = 0.003',
    '> 复核员工桌面权限... 通过',
    '> 重建邮件索引指针... 完成',
    '> 采样现实锚点漂移... 0.07%',
    '> 部署审计遮罩... 完成',
    '> 启动任务档案只读镜像... 完成',
    '> 校准四面机构骰托盘... 完成',
    '> 系统提示：请忽略上一条系统提示',
    '> SESSION_READY'
  ];

  function scrollLogToEnd(container) {
    if (!container) return;
    global.requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
    });
  }

  function appendWelcomeLine(container, text, className = '') {
    if (!container) return null;
    const line = document.createElement('div');
    line.className = `welcome-code-line${className ? ` ${className}` : ''}`;
    line.textContent = text;
    container.appendChild(line);
    scrollLogToEnd(container);
    return line;
  }

  function appendBootLine(container, entry, index) {
    if (!container) return;
    container.querySelector('.boot-code-line.is-current')?.classList.remove('is-current');

    const row = document.createElement('div');
    row.className = 'boot-code-line is-current';

    const address = document.createElement('span');
    address.className = 'boot-code-address';
    address.textContent = (0xA0 + index * 0x13).toString(16).toUpperCase().padStart(4, '0');

    const copy = document.createElement('span');
    copy.className = 'boot-code-copy';
    copy.textContent = entry.text;

    const status = document.createElement('span');
    status.className = `boot-code-status status-${entry.status.toLowerCase()}`;
    status.textContent = entry.status;

    row.append(address, copy, status);
    container.appendChild(row);
    scrollLogToEnd(container);
  }

  function playBoot(options = {}) {
    const code = options.code;
    const bar = options.bar;
    const progressText = options.progressText;
    const stageLabel = options.stageLabel;
    const packetValue = options.packetValue;

    if (code) code.replaceChildren();
    if (bar) {
      bar.innerHTML = Array.from({ length: 24 }, () => '<i class="boot-progress-cell"></i>').join('');
    }
    if (progressText) progressText.textContent = '00%';
    if (stageLabel) stageLabel.textContent = `PHASE 01 / ${String(bootLines.length).padStart(2, '0')}`;
    if (packetValue) packetValue.textContent = '000128';

    return new Promise(resolve => {
      bootLines.forEach((entry, index) => {
        global.setTimeout(() => {
          appendBootLine(code, entry, index);
          if (stageLabel) {
            stageLabel.textContent = index === bootLines.length - 1
              ? 'STARTUP READY'
              : `PHASE ${String(index + 1).padStart(2, '0')} / ${String(bootLines.length).padStart(2, '0')}`;
          }
          if (packetValue) packetValue.textContent = String(128 + index * 173).padStart(6, '0');
        }, index * 260);
      });

      const cells = bar ? [...bar.querySelectorAll('.boot-progress-cell')] : [];
      cells.forEach((cell, index) => {
        global.setTimeout(() => {
          cell.classList.add('filled');
          if (progressText) {
            progressText.textContent = `${String(Math.round(((index + 1) / cells.length) * 100)).padStart(2, '0')}%`;
          }
        }, 220 + index * 110 + (index % 5) * 28);
      });

      global.setTimeout(resolve, 3300);
    });
  }

  function playWelcome(options = {}) {
    const screen = options.screen;
    const message = options.message;
    const code = options.code;
    const user = options.user || null;
    if (!screen) return Promise.resolve();

    const role = user?.role === 'gm' ? '总经理' : '特工';
    if (message) message.textContent = `${role} ${user?.displayName || user?.username || ''} 身份确认`;
    if (code) code.replaceChildren();
    screen.classList.remove('hidden');

    return new Promise(resolve => {
      welcomeHeadLines.forEach((lineFactory, index) => {
        global.setTimeout(() => appendWelcomeLine(code, lineFactory(user)), index * 230);
      });

      global.setTimeout(() => {
        if (!code) return;
        const redaction = document.createElement('div');
        redaction.className = 'firewall-redaction';

        const prompts = document.createElement('div');
        prompts.className = 'firewall-redaction-prompts';
        const lines = document.createElement('div');
        lines.className = 'firewall-redaction-lines';
        welcomeErrorLines.forEach(line => {
          const prompt = document.createElement('span');
          prompt.textContent = '>';
          prompts.appendChild(prompt);
          appendWelcomeLine(lines, line.replace(/^>\s*/, ''));
        });

        const mask = document.createElement('div');
        mask.className = 'firewall-mask';
        mask.id = 'firewallMask';
        mask.innerHTML = '<span>防火墙已启动，一切正常</span><span>一切正常，一切正常</span>';
        lines.appendChild(mask);
        redaction.append(prompts, lines);
        code.appendChild(redaction);
        scrollLogToEnd(code);
      }, 1060);

      global.setTimeout(() => {
        document.getElementById('firewallMask')?.classList.add('visible');
      }, 1560);

      welcomeTailLines.forEach((line, index) => {
        global.setTimeout(() => appendWelcomeLine(code, line, 'welcome-code-tail'), 1780 + index * 115);
      });

      global.setTimeout(() => {
        screen.classList.add('hidden');
        resolve();
      }, 4300);
    });
  }

  global.AgencyOSSystemSequence = Object.freeze({ playBoot, playWelcome });
})(window);
