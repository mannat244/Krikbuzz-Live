import { Component } from 'react';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error('Unhandled UI error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F5F6F3] p-6 text-center">
          <div className="max-w-sm rounded-xl border border-[#E6E8E3] bg-white p-6">
            <h1 className="text-[16px] font-extrabold text-[#0B1A16]">Something went wrong</h1>
            <p className="mt-1.5 text-[13px] text-[#64748B]">
              The match centre hit an unexpected error. Reload to reconnect to the live stream.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 inline-flex h-9 items-center rounded-lg bg-[#0B1A16] px-4 text-[13px] font-semibold text-white hover:bg-[#132C25]"
            >
              Reload match centre
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
