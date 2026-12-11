// input: nums = [-3,-1,-2]
// expected: -1
class Solution {
public:
    int maxSubArray(vector<int>& nums) {
        int best = 0, cur = 0;
        for (int x : nums) {
            cur = max(x, cur + x);
            best = max(best, cur);
        }
        return best;
    }
};
