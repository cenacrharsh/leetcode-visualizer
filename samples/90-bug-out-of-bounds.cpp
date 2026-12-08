// input: nums = [1,2,3]
// expected: 6
// expect-error: runtime
class Solution {
public:
    int sum(vector<int>& nums) {
        int s = 0;
        for (int i = 0; i <= nums.size(); i++) s += nums[i];
        return s;
    }
};
