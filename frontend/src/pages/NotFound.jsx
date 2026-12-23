import { Link } from 'react-router';
import { Empty } from '../ui/index.jsx';

export const NotFound = () => (
  <Empty title="This page does not exist" action={<Link className="button button-secondary" to="/">Go to the start page</Link>}>
    The link may be old, or your role may not have access to it.
  </Empty>
);
