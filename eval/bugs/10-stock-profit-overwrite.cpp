// input: prices = [7,1,9,3,4,6,2,5,8,3,6,4,7,5,3,6,8,4,2,5,7,3,6,4,5,3,7,4,6,5,8,3,4,6,2,5,7,4,3,6,5,4,7,3,6,5,4,6,3,5]
// expected: 8
class Solution {
public:
    int maxProfit(vector<int>& prices) {
        int minPrice = INT_MAX, profit = 0;
        for (int i = 0; i < prices.size(); i++) {
            if (prices[i] < minPrice) minPrice = prices[i];
            else profit = prices[i] - minPrice;
        }
        return profit;
    }
};
