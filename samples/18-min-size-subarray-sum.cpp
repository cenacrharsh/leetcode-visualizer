// input: target = 7, nums = [2,3,1,2,4,3]
// input: target = 4, nums = [1,4,4]
// input: target = 11, nums = [1,1,1,1,1,1,1,1]
// expected: 2
// expected: 1
// expected: 0
class Solution {
public:
    int minSubArrayLen(int target, vector<int>& nums) {
        int left = 0, sum = 0, best = INT_MAX;
        for (int right = 0; right < nums.size(); right++) {
            sum += nums[right];
            while (sum >= target) {
                best = min(best, right - left + 1);
                sum -= nums[left++];
            }
        }
        return best == INT_MAX ? 0 : best;
    }
};
