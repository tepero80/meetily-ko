import { afterAll, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originalCore = { ...await import('@tauri-apps/api/core') };
const originalEvents = { ...await import('@tauri-apps/api/event') };
const originalPlatform = { ...await import('@tauri-apps/plugin-os') };

let finishSetup: () => void;
mock.module('@tauri-apps/api/core', () => ({
  ...originalCore,
  invoke: async (command: string) => {
    if (command === 'complete_onboarding') {
      await new Promise<void>(resolve => { finishSetup = resolve; });
    }
    if (command === 'check_first_launch') return false;
    return null;
  },
}));
mock.module('@tauri-apps/api/event', () => ({ ...originalEvents, listen: async () => () => {} }));
mock.module('@tauri-apps/plugin-os', () => ({ ...originalPlatform, platform: () => 'windows' }));
afterAll(() => {
  mock.module('@tauri-apps/api/core', () => originalCore);
  mock.module('@tauri-apps/api/event', () => originalEvents);
  mock.module('@tauri-apps/plugin-os', () => originalPlatform);
});

const { OnboardingProvider, useOnboarding } = await import('../../src/contexts/OnboardingContext');
const { OnboardingFlow } = await import('../../src/components/onboarding/OnboardingFlow');

function CompleteSetupButton() {
  const { completeOnboarding } = useOnboarding();
  return <button id="finish-setup" onClick={completeOnboarding}>설정 완료</button>;
}

test('notifies the layout only after onboarding completes', async () => {
  const onComplete = mock(() => {});
  const view = () => (
    <OnboardingProvider>
      <OnboardingFlow onComplete={onComplete} />
      <CompleteSetupButton />
    </OnboardingProvider>
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => { renderer = create(view()); });
    expect(onComplete).not.toHaveBeenCalled();

    let pending: Promise<void> | undefined;
    await act(async () => { pending = renderer!.root.findByProps({ id: 'finish-setup' }).props.onClick(); });
    expect(onComplete).not.toHaveBeenCalled();

    await act(async () => {
      finishSetup();
      await pending;
    });
    expect(onComplete).toHaveBeenCalledTimes(1);

    await act(async () => renderer!.update(view()));
    expect(onComplete).toHaveBeenCalledTimes(1);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
  }
});
