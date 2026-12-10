export function ReminderMessagePreview({ message }: { message: string }) {
  return (
    <div aria-label="Prévia da mensagem" role="region" style={{
      width: '100%', maxWidth: 420, boxSizing: 'border-box', padding: '12px 14px',
      border: '1px solid var(--panel-line-strong)', borderRadius: 12, marginTop: 12,
      whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.5,
    }}>
      {message.split(/(\*[^*\n]+\*)/).map((part, index) =>
        index % 2 ? <strong key={index}>{part.slice(1, -1)}</strong> : part)}
    </div>
  );
}
