import { Loader2, ShoppingCart } from 'lucide-react';

interface Props {
  disabled: boolean;
  loading: boolean;
  onClick: () => void;
}

export function BuyButton({ disabled, loading, onClick }: Props) {
  return (
    <button className="buy-button" disabled={disabled || loading} onClick={onClick} type="button">
      {loading ? (
        <Loader2 className="spin" size={19} aria-hidden="true" />
      ) : (
        <ShoppingCart size={19} aria-hidden="true" />
      )}
      <span>{loading ? 'Reserving' : 'Buy now'}</span>
    </button>
  );
}
