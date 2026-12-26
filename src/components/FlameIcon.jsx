// Chama da ofensiva (dias seguidos): gordinha, de pontas arredondadas, laranja
// com o miolo amarelo. `size` é a altura em px. Com `muted`, fica cinza
// (ofensiva zerada).
export default function FlameIcon({ size = 28, muted = false }) {
  return (
    <svg
      width={(size * 48) / 56}
      height={size}
      viewBox="0 0 48 56"
      aria-hidden="true"
      style={muted ? { opacity: 0.4, filter: "grayscale(1)" } : undefined}
    >
      <path
        fill="#FF7F0A"
        d="M27 3.6C31 11 44 20 44 34.5C44 46 35 54 24 54C13 54 4 46 4 34.5C4 28 5 22.5 6.6 17.8C7.3 15.7 9.6 15.3 11.2 16.7L15.5 20.3C18.5 16 20.5 10 22 4.2C22.7 1.6 25.7 1.2 27 3.6Z"
      />
      <path
        fill="#FFC928"
        d="M25.8 27.4C28.3 31 34 34.5 34 40.5C34 46 29.5 49.5 24 49.5C18.5 49.5 14 46 14 40.5C14 34.5 19.7 31 22.2 27.4C23.1 26.1 24.9 26.1 25.8 27.4Z"
      />
    </svg>
  );
}
