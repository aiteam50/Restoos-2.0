export type OrderStatus =
  | 'new' | 'accepted' | 'preparing' | 'ready'
  | 'out_for_delivery' | 'delivered' | 'completed'
  | 'rejected' | 'cancelled';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  new: 'New', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready',
  out_for_delivery: 'Out for delivery', delivered: 'Delivered', completed: 'Completed',
  rejected: 'Rejected', cancelled: 'Cancelled',
};
export const ACTIVE_STATUSES: OrderStatus[] = ['new', 'accepted', 'preparing', 'ready', 'out_for_delivery'];
export const KITCHEN_STATUSES: OrderStatus[] = ['accepted', 'preparing'];

