import React, { useState } from 'react';
import { Dices, RotateCcw, Send } from 'lucide-react';
import { GamePlayer, GameState, RpsMove } from '../types';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const RPS_OPTIONS: Array<{ move: RpsMove; emoji: string; label: string }> = [
  { move: 'rock', emoji: '✊', label: 'Rock' },
  { move: 'paper', emoji: '✋', label: 'Paper' },
  { move: 'scissors', emoji: '✌️', label: 'Scissors' },
];
const RPS_EMOJI: Record<RpsMove, string> = {
  rock: '✊',
  paper: '✋',
  scissors: '✌️',
};

function playerLabel(players: GamePlayer[], seat: 0 | 1, mySeat: 0 | 1 | -1): string {
  const p = players.find((pl) => pl.seat === seat);
  if (!p) return 'Waiting...';
  return seat === mySeat ? `${p.displayName} (You)` : p.displayName;
}

export function TicTacToeBoard({
  game,
  mySeat,
  onMove,
}: {
  game: GameState;
  mySeat: 0 | 1 | -1;
  onMove: (payload: Record<string, unknown>) => void;
}) {
  const ttt = game.tictactoe;
  if (!ttt) return null;
  const bothSeated = game.players.filter((p) => p.seat === 0 || p.seat === 1).length >= 2;
  const isMyTurn = bothSeated && ttt.winnerSeat === null && mySeat === ttt.turnSeat;

  let statusText = '';
  if (!bothSeated) statusText = 'Waiting for an opponent to join...';
  else if (ttt.winnerSeat === 'draw') statusText = "It's a draw!";
  else if (ttt.winnerSeat === 0 || ttt.winnerSeat === 1) {
    statusText =
      ttt.winnerSeat === mySeat
        ? 'You won this round!'
        : `${playerLabel(game.players, ttt.winnerSeat, mySeat)} won!`;
  } else {
    statusText = isMyTurn
      ? `Your turn (${mySeat === 0 ? 'X' : 'O'})`
      : `${playerLabel(game.players, ttt.turnSeat, mySeat)}'s turn (${ttt.turnSeat === 0 ? 'X' : 'O'})`;
  }

  return (
    <div className="space-y-4">
      <div
        className="text-center text-xs font-extrabold uppercase tracking-wider py-2 px-3 rounded-xl"
        style={{
          backgroundColor:
            ttt.winnerSeat !== null
              ? 'rgba(16, 185, 129, 0.16)'
              : isMyTurn
                ? 'rgba(112, 82, 255, 0.2)'
                : 'var(--rk-surface-secondary)',
          color:
            ttt.winnerSeat !== null
              ? '#10B981'
              : isMyTurn
                ? 'var(--rk-accent)'
                : 'var(--rk-text-secondary)',
        }}
      >
        {statusText}
      </div>

      <div className="grid grid-cols-3 gap-2.5 max-w-[300px] mx-auto">
        {ttt.board.map((cell, idx) => {
          const isWin = ttt.winLine?.includes(idx) ?? false;
          const clickable = isMyTurn && cell === null;
          return (
            <button
              key={idx}
              type="button"
              disabled={!clickable}
              onClick={() => onMove({ cell: idx })}
              aria-label={`Cell ${idx + 1}`}
              className="aspect-square rounded-2xl border flex items-center justify-center text-4xl font-black transition-transform active:scale-95 disabled:cursor-default cursor-pointer"
              style={{
                backgroundColor: isWin
                  ? 'rgba(16, 185, 129, 0.2)'
                  : cell !== null
                    ? 'var(--rk-surface)'
                    : 'var(--rk-surface-secondary)',
                borderColor: isWin
                  ? '#10B981'
                  : clickable
                    ? 'var(--rk-border)'
                    : 'var(--rk-border-subtle)',
                color: cell === 0 ? '#7052FF' : cell === 1 ? '#FF3E83' : 'transparent',
              }}
            >
              {cell === 0 ? 'X' : cell === 1 ? 'O' : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Connect4Board({
  game,
  mySeat,
  onMove,
}: {
  game: GameState;
  mySeat: 0 | 1 | -1;
  onMove: (payload: Record<string, unknown>) => void;
}) {
  const c4 = game.connect4;
  if (!c4) return null;
  const bothSeated = game.players.filter((p) => p.seat === 0 || p.seat === 1).length >= 2;
  const isMyTurn = bothSeated && c4.winnerSeat === null && mySeat === c4.turnSeat;

  let statusText = '';
  if (!bothSeated) statusText = 'Waiting for an opponent to join...';
  else if (c4.winnerSeat === 'draw') statusText = "It's a draw!";
  else if (c4.winnerSeat === 0 || c4.winnerSeat === 1) {
    statusText =
      c4.winnerSeat === mySeat
        ? 'Connect 4 — You win!'
        : `${playerLabel(game.players, c4.winnerSeat, mySeat)} wins!`;
  } else {
    statusText = isMyTurn
      ? `Your turn — tap a column (${mySeat === 0 ? 'Violet' : 'Pink'})`
      : `${playerLabel(game.players, c4.turnSeat, mySeat)}'s turn`;
  }

  return (
    <div className="space-y-3">
      <div
        className="text-center text-xs font-extrabold uppercase tracking-wider py-2 px-3 rounded-xl"
        style={{
          backgroundColor:
            c4.winnerSeat !== null
              ? 'rgba(16, 185, 129, 0.16)'
              : isMyTurn
                ? 'rgba(56, 189, 248, 0.2)'
                : 'var(--rk-surface-secondary)',
          color:
            c4.winnerSeat !== null
              ? '#10B981'
              : isMyTurn
                ? '#38BDF8'
                : 'var(--rk-text-secondary)',
        }}
      >
        {statusText}
      </div>

      {/* Column drop buttons */}
      <div className="grid grid-cols-7 gap-1.5 max-w-[360px] mx-auto px-1">
        {Array.from({ length: 7 }).map((_, col) => {
          const full = c4.board[col] !== null;
          const canDrop = isMyTurn && !full;
          return (
            <button
              key={col}
              type="button"
              disabled={!canDrop}
              onClick={() => onMove({ col })}
              aria-label={`Drop disc in column ${col + 1}`}
              className="h-7 rounded-lg text-[11px] font-black transition-opacity disabled:opacity-25 cursor-pointer"
              style={{
                backgroundColor: canDrop ? (mySeat === 0 ? '#7052FF' : '#FF3E83') : 'var(--rk-surface-secondary)',
                color: '#FFFFFF',
              }}
            >
              ↓
            </button>
          );
        })}
      </div>

      {/* 6x7 Board */}
      <div
        className="rounded-2xl border p-2 max-w-[360px] mx-auto grid grid-cols-7 gap-1.5"
        style={{
          backgroundColor: 'var(--rk-surface-secondary)',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        {c4.board.map((cell, idx) => {
          const col = idx % 7;
          const isWin = c4.winCells?.includes(idx) ?? false;
          const isLast = c4.lastCell === idx;
          const canDrop = isMyTurn && c4.board[col] === null;
          return (
            <button
              key={idx}
              type="button"
              disabled={!canDrop}
              onClick={() => onMove({ col })}
              aria-label={`Row ${Math.floor(idx / 7) + 1} column ${col + 1}`}
              className="aspect-square rounded-full border transition-transform active:scale-95 disabled:cursor-default cursor-pointer"
              style={{
                backgroundColor:
                  cell === 0 ? '#7052FF' : cell === 1 ? '#FF3E83' : 'var(--rk-bg)',
                borderColor: isWin
                  ? '#10B981'
                  : isLast
                    ? '#F8FAFC'
                    : 'var(--rk-border-subtle)',
                borderWidth: isWin ? 3 : isLast ? 2 : 1,
                boxShadow: isWin ? '0 0 12px rgba(16,185,129,0.6)' : undefined,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function RpsBoard({
  game,
  mySeat,
  onMove,
}: {
  game: GameState;
  mySeat: 0 | 1 | -1;
  onMove: (payload: Record<string, unknown>) => void;
}) {
  const rps = game.rps;
  if (!rps) return null;
  const bothSeated = game.players.filter((p) => p.seat === 0 || p.seat === 1).length >= 2;
  const myLocked = rps.myLockedMove;
  const oppSeat: 0 | 1 = mySeat === 0 ? 1 : 0;
  const oppLocked = mySeat === 0 ? rps.p1Locked : mySeat === 1 ? rps.p0Locked : false;
  const isFinished = rps.winnerSeat !== null;

  return (
    <div className="space-y-4">
      <div
        className="text-center text-xs font-extrabold uppercase tracking-wider py-2 px-3 rounded-xl"
        style={{
          backgroundColor: isFinished
            ? 'rgba(16, 185, 129, 0.16)'
            : 'var(--rk-surface-secondary)',
          color: isFinished ? '#10B981' : 'var(--rk-text-secondary)',
        }}
      >
        {!bothSeated
          ? 'Waiting for an opponent to join...'
          : isFinished
            ? rps.winnerSeat === mySeat
              ? 'You won the match!'
              : `${playerLabel(game.players, rps.winnerSeat!, mySeat)} won the match!`
            : `Round ${rps.round} · First to ${rps.firstTo}`}
      </div>

      {/* Last Round Reveal */}
      {rps.lastRound ? (
        <div
          className="rounded-2xl border p-3.5 flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="text-center flex-1">
            <div className="text-[10px] font-bold uppercase truncate" style={{ color: 'var(--rk-text-muted)' }}>
              {playerLabel(game.players, 0, mySeat)}
            </div>
            <div className="text-3xl mt-1">{RPS_EMOJI[rps.lastRound.p0Move]}</div>
          </div>
          <div className="text-center px-2">
            <div className="text-[10px] font-black uppercase" style={{ color: 'var(--rk-accent)' }}>
              R{rps.lastRound.round}
            </div>
            <div className="text-[11px] font-bold mt-0.5" style={{ color: 'var(--rk-text)' }}>
              {rps.lastRound.winnerSeat === 'draw'
                ? 'Draw'
                : rps.lastRound.winnerSeat === mySeat
                  ? 'You won'
                  : 'Lost'}
            </div>
          </div>
          <div className="text-center flex-1">
            <div className="text-[10px] font-bold uppercase truncate" style={{ color: 'var(--rk-text-muted)' }}>
              {playerLabel(game.players, 1, mySeat)}
            </div>
            <div className="text-3xl mt-1">{RPS_EMOJI[rps.lastRound.p1Move]}</div>
          </div>
        </div>
      ) : null}

      {/* Secret Pick Buttons */}
      {bothSeated && !isFinished && (mySeat === 0 || mySeat === 1) ? (
        <div className="space-y-2.5">
          <div className="text-center text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
            {myLocked
              ? oppLocked
                ? 'Revealing...'
                : `Locked in ${RPS_EMOJI[myLocked]} · Waiting for ${playerLabel(game.players, oppSeat, mySeat)}...`
              : oppLocked
                ? `${playerLabel(game.players, oppSeat, mySeat)} has locked in! Pick yours:`
                : 'Pick your move (hidden until both lock in):'}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {RPS_OPTIONS.map((opt) => {
              const selected = myLocked === opt.move;
              return (
                <button
                  key={opt.move}
                  type="button"
                  disabled={Boolean(myLocked)}
                  onClick={() => onMove({ move: opt.move })}
                  className="rounded-2xl border py-4 flex flex-col items-center gap-1.5 transition-transform active:scale-95 disabled:cursor-default cursor-pointer"
                  style={{
                    backgroundColor: selected
                      ? 'rgba(255, 62, 131, 0.18)'
                      : 'var(--rk-surface-secondary)',
                    borderColor: selected ? '#FF3E83' : 'var(--rk-border-subtle)',
                    opacity: myLocked && !selected ? 0.45 : 1,
                  }}
                >
                  <span className="text-3xl">{opt.emoji}</span>
                  <span className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Compact History Strip */}
      {rps.history.length > 0 ? (
        <div className="flex items-center gap-1.5 flex-wrap justify-center">
          {rps.history.map((h) => (
            <span
              key={h.round}
              className="px-2 py-1 rounded-lg text-[10px] font-bold border"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              {RPS_EMOJI[h.p0Move]}v{RPS_EMOJI[h.p1Move]}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function WordGuessBoard({
  game,
  mySeat,
  onMove,
}: {
  game: GameState;
  mySeat: 0 | 1 | -1;
  onMove: (payload: Record<string, unknown>) => void;
}) {
  const wg = game.wordguess;
  const [wordInput, setWordInput] = useState('');
  const [hintInput, setHintInput] = useState('');
  if (!wg) return null;

  const bothSeated = game.players.filter((p) => p.seat === 0 || p.seat === 1).length >= 2;
  const isSetter = mySeat === wg.setterSeat;
  const isGuesser = (mySeat === 0 || mySeat === 1) && mySeat !== wg.setterSeat;
  const wrongLeft = Math.max(0, wg.maxWrong - wg.wrongCount);

  if (!bothSeated) {
    return (
      <div
        className="text-center text-xs font-extrabold uppercase tracking-wider py-3 px-4 rounded-xl"
        style={{
          backgroundColor: 'var(--rk-surface-secondary)',
          color: 'var(--rk-text-secondary)',
        }}
      >
        Waiting for an opponent to join...
      </div>
    );
  }

  if (wg.phase === 'setting') {
    if (!isSetter) {
      return (
        <div
          className="rounded-2xl border p-6 text-center space-y-2"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="text-2xl">🤔</div>
          <div className="text-sm font-bold" style={{ color: 'var(--rk-text)' }}>
            {playerLabel(game.players, wg.setterSeat, mySeat)} is picking a secret word...
          </div>
          <p className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
            Get ready to guess once it locks in!
          </p>
        </div>
      );
    }

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const cleaned = wordInput.trim().toUpperCase().replace(/[^A-Z]/g, '');
          if (cleaned.length < 3 || cleaned.length > 14) return;
          onMove({ word: cleaned, hint: hintInput.trim() });
          setWordInput('');
          setHintInput('');
        }}
        className="rounded-2xl border p-4 space-y-3"
        style={{
          backgroundColor: 'var(--rk-surface-secondary)',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        <div className="text-xs font-extrabold uppercase tracking-wider" style={{ color: '#10B981' }}>
          Your Turn to Set the Secret Word
        </div>
        <input
          type="text"
          value={wordInput}
          onChange={(e) => setWordInput(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 14))}
          placeholder="SECRET WORD (3–14 letters)"
          className="w-full rounded-xl border px-3.5 py-2.5 text-sm font-mono font-bold uppercase tracking-widest bg-transparent outline-none"
          style={{ borderColor: 'var(--rk-border)', color: 'var(--rk-text)' }}
        />
        <input
          type="text"
          value={hintInput}
          onChange={(e) => setHintInput(e.target.value.slice(0, 80))}
          placeholder="Optional hint (e.g. Movie night snack)"
          className="w-full rounded-xl border px-3.5 py-2 text-xs bg-transparent outline-none"
          style={{ borderColor: 'var(--rk-border-subtle)', color: 'var(--rk-text)' }}
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={wordInput.length < 3}
            className="flex-1 py-2.5 rounded-full text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: '#10B981' }}
          >
            <Send size={13} /> Lock Word
          </button>
          <button
            type="button"
            onClick={() => onMove({ random: true })}
            className="px-4 py-2.5 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer"
            style={{ borderColor: 'var(--rk-border)', color: 'var(--rk-text)' }}
          >
            <Dices size={14} /> Random
          </button>
        </div>
      </form>
    );
  }

  const displayChars = (wg.revealedWord && (wg.phase === 'won' || wg.phase === 'lost')
    ? wg.revealedWord
    : wg.maskedWord
  ).split('');

  return (
    <div className="space-y-4">
      <div
        className="text-center text-xs font-extrabold uppercase tracking-wider py-2 px-3 rounded-xl"
        style={{
          backgroundColor:
            wg.phase === 'won' || wg.phase === 'lost'
              ? 'rgba(16, 185, 129, 0.16)'
              : 'var(--rk-surface-secondary)',
          color:
            wg.phase === 'won' || wg.phase === 'lost'
              ? '#10B981'
              : 'var(--rk-text-secondary)',
        }}
      >
        {wg.phase === 'won'
          ? `Solved! ${wg.winnerSeat === mySeat ? 'You won!' : `${playerLabel(game.players, wg.winnerSeat!, mySeat)} guessed it!`}`
          : wg.phase === 'lost'
            ? `Out of tries — word was ${wg.revealedWord}`
            : isSetter
              ? `Secret: ${wg.revealedWord} · ${wrongLeft} tries left`
              : `${wrongLeft} wrong ${wrongLeft === 1 ? 'try' : 'tries'} left`}
      </div>

      {/* Lives indicator */}
      <div className="flex items-center justify-center gap-1.5">
        {Array.from({ length: wg.maxWrong }).map((_, i) => (
          <span
            key={i}
            className="w-6 h-2 rounded-full transition-colors"
            style={{
              backgroundColor: i < wrongLeft ? '#10B981' : 'rgba(239, 68, 68, 0.35)',
            }}
          />
        ))}
      </div>

      {/* Masked word tiles */}
      <div className="flex items-center justify-center gap-1.5 flex-wrap py-2">
        {displayChars.map((ch, i) => (
          <div
            key={i}
            className="w-8 h-10 rounded-lg border flex items-center justify-center text-base font-black font-mono"
            style={{
              backgroundColor: ch === '_' ? 'var(--rk-surface-secondary)' : 'var(--rk-surface)',
              borderColor: ch === '_' ? 'var(--rk-border)' : '#10B981',
              color: 'var(--rk-text)',
            }}
          >
            {ch === '_' ? '' : ch}
          </div>
        ))}
      </div>

      {wg.hint ? (
        <div className="text-center text-xs" style={{ color: 'var(--rk-text-muted)' }}>
          Hint: <span style={{ color: 'var(--rk-text-secondary)' }}>{wg.hint}</span>
        </div>
      ) : null}

      {/* Letter keyboard for guesser */}
      {wg.phase === 'guessing' && isGuesser ? (
        <div className="grid grid-cols-7 gap-1.5 max-w-[360px] mx-auto">
          {ALPHABET.map((letter) => {
            const guessed = wg.guessedLetters.includes(letter);
            return (
              <button
                key={letter}
                type="button"
                disabled={guessed}
                onClick={() => onMove({ letter })}
                className="h-9 rounded-lg border text-xs font-extrabold transition-transform active:scale-95 disabled:opacity-30 cursor-pointer"
                style={{
                  backgroundColor: guessed ? 'var(--rk-bg)' : 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text)',
                }}
              >
                {letter}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function GameRematchBar({
  onRematch,
  show,
}: {
  onRematch: () => void;
  show: boolean;
}) {
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={onRematch}
      className="w-full py-2.5 rounded-full text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
      style={{ backgroundColor: 'var(--rk-accent)' }}
    >
      <RotateCcw size={14} /> Rematch
    </button>
  );
}
