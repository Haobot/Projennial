'use strict';
/**
 * desktop/preload.js —— 渲染进程与主进程之间的唯一桥梁
 *
 * 为什么需要它：
 *   main.js 的 webPreferences 是 contextIsolation:true + nodeIntegration:false，
 *   页面（由内嵌服务在 http://127.0.0.1:<port> 提供）完全拿不到 Electron 能力。
 *   要弹系统「选择文件夹」对话框，必须显式开一条受控的 IPC 通道。
 *
 * 安全约束（改动前先读）：
 *   1. 只暴露 pickDirectory 一个方法，**不暴露 ipcRenderer 本身、不暴露任意 invoke**。
 *      把 ipcRenderer 交给页面 = 把主进程的全部 IPC 面交出去。
 *   2. 只做「选择目录」这一类无副作用操作：不读文件内容、不写文件、不执行命令。
 *   3. 页面来源是 http://127.0.0.1:<随机端口>，且只监听本机，风险面已很小；
 *      即便如此也保持白名单式暴露，不加「通用调用」后门。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pmDesktop', {
  /** 是否运行在桌面壳内 —— 前端据此决定走 IPC 还是走服务端接口 */
  isDesktop: true,
  /**
   * 弹系统「选择文件夹」对话框。
   * @param {string} [defaultPath] 初始定位目录（一般传输入框里已有的值）
   * @returns {Promise<{canceled:boolean, path:string, error?:string}>}
   */
  pickDirectory: (defaultPath) => ipcRenderer.invoke('pm:pick-directory', defaultPath ? String(defaultPath) : '')
});
