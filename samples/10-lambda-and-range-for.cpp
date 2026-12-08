// input: nums = [3,1,2]
// expected: 6
class Solution {
public:
    int sumAll(vector<int>& nums) {
        int total = 0;
        auto add = [&](int x) {
            total += x;
        };
        for (int x : nums) add(x);
        for (auto [a, b] : vector<pair<int,int>>{{1, 2}}) total += a - b + 1;
        return total;
    }
};
