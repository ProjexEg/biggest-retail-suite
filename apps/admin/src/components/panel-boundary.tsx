'use client';
import { Component, type ErrorInfo, type ReactNode } from 'react';

export default class PanelBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[admin] panel render failed', { panel: this.props.name, error, stack: info.componentStack });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="data-panel" aria-label="تعذر تحميل القسم">
      <div className="notice error" role="alert">لم يفتح هذا القسم. باقي الصفحة ما زال متاحًا. لو كنت بتحفظ تعديلًا، راجع النتيجة قبل إعادة الحفظ.</div>
      <button type="button" className="secondary-action" onClick={() => this.setState({ failed: false })}>إعادة فتح القسم</button>
    </section>;
  }
}
