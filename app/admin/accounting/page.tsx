import {redirect} from 'next/navigation';
import {isAdmin} from '../../../lib/security';
import Accounting from './workspace';
export const dynamic='force-dynamic';
export default async function AccountingPage(){if(!(await isAdmin()))redirect('/admin?module=accounting');return <Accounting/>;}
