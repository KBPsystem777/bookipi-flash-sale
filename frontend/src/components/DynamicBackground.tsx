import './DynamicBackground.css';

export const DynamicBackground = () => {
  return (
    <div className="dynamic-bg">
      <div className="bg-gradient" />
      <div className="bg-grid" />
      <div className="bg-dots" />
      <div className="bg-streams">
        {[...Array(12)].map((_, i) => (
          <div key={i} className={`stream stream-${i}`} />
        ))}
      </div>
      <div className="bg-grain" />
    </div>
  );
};
