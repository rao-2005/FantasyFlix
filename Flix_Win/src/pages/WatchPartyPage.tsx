import React, { useState } from 'react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Users, LogOut } from 'lucide-react';

export function WatchPartyPage() {
  const { roomId, isHost, joinRoom, leaveRoom } = useWatchPartyStore();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleJoin = async () => {
    if (code.length !== 6) return;
    setLoading(true);
    const success = await joinRoom(code);
    setLoading(false);
    if (!success) {
      alert('Invalid room code');
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ marginTop: 60 }}
    >
      
      {roomId ? (
        <div style={{ backgroundColor: 'var(--card-bg)', padding: 32, borderRadius: 16 }}>
          <h2>Current Room: {roomId}</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: 24 }}>
            {isHost ? 'You are the host. When you play a movie, others will sync to your playback.' : 'You are a guest. Your playback will sync to the host.'}
          </p>
          <button 
            onClick={leaveRoom}
            style={{ padding: '12px 24px', backgroundColor: '#FF3B30', color: 'white', border: 'none', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <LogOut size={20} /> Leave Room
          </button>
        </div>
      ) : (
        <div style={{ backgroundColor: 'var(--card-bg)', padding: 32, borderRadius: 16, maxWidth: 400 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}><Users /> Join a Room</h2>
          <input 
            type="text" 
            placeholder="6-digit code" 
            value={code}
            onChange={e => setCode(e.target.value)}
            maxLength={6}
            style={{ width: '100%', padding: '16px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)', backgroundColor: 'transparent', color: 'white', fontSize: 24, textAlign: 'center', letterSpacing: 8, marginBottom: 16 }}
          />
          <button 
            onClick={handleJoin}
            disabled={code.length !== 6 || loading}
            style={{ width: '100%', padding: '16px', backgroundColor: 'var(--accent)', color: 'white', border: 'none', borderRadius: 8, fontSize: 16, fontWeight: 'bold', cursor: code.length === 6 ? 'pointer' : 'not-allowed', opacity: code.length === 6 ? 1 : 0.5 }}
          >
            {loading ? 'Joining...' : 'Join Room'}
          </button>
        </div>
      )}
    </motion.div>
  );
}
