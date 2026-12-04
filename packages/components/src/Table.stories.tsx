import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from './Table';

const meta: Meta = { title: 'Components/Table' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Table>
      <TableCaption>Products</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>SKU</TableHead>
          <TableHead>Name</TableHead>
          <TableHead align="end">Stock</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>CH-001</TableCell>
          <TableCell>Oak chair</TableCell>
          <TableCell align="end">12</TableCell>
        </TableRow>
        <TableRow data-selected>
          <TableCell>TB-002</TableCell>
          <TableCell>Birch table</TableCell>
          <TableCell align="end">3</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
};
