interface Window {
  acodex: {
    /** 调用桌面能力。
     * @param channel 预加载白名单中的通道名称。
     * @param payload 通道接收的可序列化参数。
     * @return 主进程返回的通道专属响应。
     * @throws 通道无效或主进程操作失败时拒绝 Promise。
     */
    invoke(channel: string, payload?: unknown): Promise<any>;
    /** 订阅 Agent 进度。
     * @param callback 接收公开进度事件。
     * @return 解除订阅的方法。
     */
    onEvent(callback: (event: any) => void): () => void;
    /** 订阅更新状态。
     * @param callback 接收公开更新快照。
     * @return 解除订阅的方法。
     */
    onUpdate(callback: (snapshot: any) => void): () => void;
    /** 订阅原生菜单命令。
     * @param callback 接收菜单命令名称。
     * @return 解除订阅的方法。
     */
    onMenu(callback: (command: string) => void): () => void;
    /** 订阅更新安装前的草稿确认请求。
     * @param callback 接收主进程的确认请求。
     * @return 解除订阅的方法。
     */
    onPrepareUpdate(callback: (request: any) => void): () => void;
  };
}
