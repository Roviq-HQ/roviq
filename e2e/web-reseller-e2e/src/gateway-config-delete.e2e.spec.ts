import { testIds } from '@roviq/ui/testing/testid-registry';
import { openGatewayPayment } from '../../shared/billing-fixture';
import { expect, test } from '../../shared/console-guardian';

const { resellerBillingGateway } = testIds;

// The first delete is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

test('a gateway with an unfinished payment is kept, and can be deleted once it is paid', async ({
  page,
  request,
}) => {
  const payment = await openGatewayPayment(request);
  await page.goto('/en/billing/gateway-configs');
  const card = page.getByTestId(resellerBillingGateway.card(payment.configId));

  await card.click();
  await page.getByTestId(resellerBillingGateway.deleteBtn).click();
  await expect(page.getByText('online payments that are not completed yet')).toBeVisible();
  await page.reload();
  await expect(card).toBeVisible();

  await payment.complete();
  await card.click();
  await page.getByTestId(resellerBillingGateway.deleteBtn).click();
  await expect(card).toHaveCount(0);
});
