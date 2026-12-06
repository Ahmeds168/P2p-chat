import { useEffect } from 'react';
import ChatScreen from './components/ChatScreen';
import JoinScreen from './components/JoinScreen';
import UpdateBanner from './components/UpdateBanner';
import { useChat } from './store';

export default function App() {
  const applyEvent = useChat((s) => s.applyEvent);
  const status = useChat((s) => s.status);
  const room = useChat((s) => s.room);

  // Subscribe once to events coming from the P2P layer in the main process.
  useEffect(() => window.p2p.onEvent(applyEvent), [applyEvent]);

  const inRoom = room !== '' && (status === 'joined' || status === 'joining');
  return (
    <>
      <UpdateBanner />
      {inRoom ? <ChatScreen /> : <JoinScreen />}
    </>
  );
}
