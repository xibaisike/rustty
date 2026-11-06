export class RenderQueue {
  enqueue(task: () => void): void {
    task();
  }
}
